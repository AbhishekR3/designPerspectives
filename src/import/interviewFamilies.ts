/**
 * The one table of the interview's card families (COD-17). Saving, the analysis, the plan and the build all read it, so a choice
 * can never mean one thing where it is saved and another where it is built. The keys of the choices and fields are part of the
 * format of `architecture/import/interview.json`: do not rename one. Data and small pure helpers only.
 *
 * A card's ID comes from what the scan found (`c1:system:Stripe`), so an answer survives a new scan. IDs with `ask:` belong to
 * no candidate, which keeps them apart from a folder or a service with the same name. The standing questions (`cN:ask:<key>`)
 * are in interviewBank.ts and use the same `ChoiceSpec` and `FieldSpec`.
 *
 * Texts are plain, never Markdown. `{x}` is filled by `fill`; which values a family gets is in its `variants` comment. A number
 * never stands alone in a text: `{files}`, `{packages}` and `{imports}` are phrases made by `counted` ("1 source file", "14 source files").
 */

import type {
  ImportObjectType,
  InterviewAnswer,
  InterviewCard,
  InterviewChoice,
  InterviewColumn,
  InterviewField,
  InterviewLevel,
  InterviewOption,
  InterviewOptions,
  InterviewStep,
  InterviewTicks,
  ScanEcosystem,
} from "../shared/types.js";
import { languageName, languageOf } from "../core/fileTypes.js";
import { slugify, splitTech } from "../core/modelEdits.js";
import { trimEndSlashes } from "../core/util.js";
import { bmoLineId, bmoObjectId, checkCardId, readBmoId } from "../shared/interviewIds.js";
import { ANSWER_MAX, SCAN_ECOSYSTEMS } from "../shared/types.js";
import { rowsOf, standing, type StandingQuestion } from "./interviewBank.js";
import { OUTSIDE_GROUP, TEXTS } from "./interviewTexts.js";

// ---------------------------------------------------------------- the shape

/** What an answer writes. `value`: a field of something that has its own card or is on main. `plan`: it only decides which cards exist. */
export type Writes = "object" | "line" | "value" | "intake" | "plan";

/** Which options the plan fills in (interviewCards.ts). Each gives `el:` and `card:` options unless said otherwise. */
export type OptionSource =
  /** Outside systems: on main, and the C1 cards not rejected. */
  | "systems"
  /** Systems on main that are not external (`about:own-system`). */
  | "own-systems"
  /** Containers of the own system: on main, and the C2 cards not rejected. */
  | "containers"
  /** The ends a line of C2 can have: `containers`, then the outside systems on main under a heading of their own (`OUTSIDE_GROUP`). */
  | "ends"
  /** Containers on main with source files below their code paths, but none that loses them all to another one with the same paths (`TEXTS.sameCode`). */
  | "containers-with-code"
  /** Components of the section's container: on main, and its cards not rejected. */
  | "components"
  /** Containers on main whose `archType` is a database, a cache, a queue or a storage. */
  | "stores"
  /** Whom `c3:ask:<container>:entry` asks about: people, systems and other containers of main with a line to the container that ends at none of its components yet, and the ones its answer names. Only `el:`. */
  | "callers"
  /** The compose services of a shared-code card, as `card:c2:<key>`. */
  | "services"
  /** Component folders whose own card is open, and the ones ticked here (their cards went away), as `card:c3:<folder>`. */
  | "open-folders"
  /** Source files of the container, the first 40, by path; no tests (`isTestFile`) and no `__init__.py`. The ID is the path. */
  | "files"
  /** Unknown packages. The ID is `<ecosystem>:<name>`. */
  | "packages"
  /** Left-out folders. The ID is the path. */
  | "skipped";

export interface ColumnSpec extends Omit<InterviewColumn, "options"> {
  options?: readonly InterviewOption[];
  fill?: OptionSource;
}

export type FieldSpec = { key: string; label: string; required?: true; hint?: string } & (
  | { kind: "text"; max: number; lines?: number }
  | { kind: "pick"; options?: readonly InterviewOption[]; fill?: OptionSource; typed?: string; max?: number }
  | { kind: "ticks"; options?: readonly InterviewOption[]; fill?: OptionSource; typed?: string; max?: number }
  | { kind: "each"; fill: OptionSource; options: readonly InterviewOption[]; value: string }
  | { kind: "rows"; columns: readonly ColumnSpec[]; max: number }
  | { kind: "keyCode"; max: number }
);

export interface ChoiceSpec {
  key: string;
  label: string;
  hint?: string;
  /** The card's candidate is rejected (`outcomesOf`). For `c2:shared` see that family. */
  rejects?: true;
  /** Empty: the answer is only stored. */
  writes: readonly Writes[];
  /** Families whose cards appear because of this choice. */
  opens?: readonly FamilyKey[];
  fields?: readonly FieldSpec[];
}

/** A family's wording for one situation: the question, the reason, and the choices in the order shown (the first is dp's proposal). */
export interface Wording {
  question: string;
  why: string;
  choices: readonly string[];
  /** Other labels for choices of the family, filled as the question is. The key keeps its meaning. */
  labels?: Readonly<Record<string, string>>;
  /** The family's fields stand on this choice, not on the card: dp proposes to write nothing, so there is nothing of it to check. */
  fieldsOn?: string;
}

export interface CardFamily {
  key: FamilyKey;
  /** The ID, for a reader. `familyOf` parses it. */
  id: string;
  /** `any`: a card about an object or a line of any level; it stands in the section of that object. null: section `about`, and `bmo` for `check:`. */
  level: InterviewLevel | "any" | null;
  /** A group of `GROUPS` for that section. */
  group: string;
  basis: "computed" | "approximate" | "heuristic" | "person" | "bmo";
  /** Whether dp found something that backs its proposal, so that "Approve all of these" may take it. `some`: the plan decides for each card (interviewCards.ts). */
  backed: "always" | "some" | "never";
  variants: Readonly<Record<string, Wording>>;
  /** Shown all the time, prefilled where the plan can. */
  fields: readonly FieldSpec[];
  choices: readonly ChoiceSpec[];
  /** "I don't know" puts the question on the checklist. */
  checklist: boolean;
  /**
   * How a stored answer is held against the card of today. `of`: another fingerprint makes it `changed`, for `c2:shared` also
   * another list of services (`PlannedCard.items`). `items`: an item with no stored decision does (packages, folders, containers).
   * `never`: the answer stands (the intake, rows a person typed, and what BMO found: that is made from its answer).
   */
  compare: "of" | "items" | "never";
  /** It can become `inModel`. */
  reaches: boolean;
}

// ---------------------------------------------------------------- limits and shared parts

export const NAME_CHARS = 200;
export const LABEL_CHARS = 200;
export const TEXT_CHARS = 500;
export const TECHNOLOGY_CHARS = 200;
export const LIST_CHARS = 5_000;
export const ROWS_MAX = 50;
export const KEY_CODE_PER_CARD = 5;
/** Packages one card shows; the rest is counted in words. */
export const PACKAGES_SHOWN = 300;
/** More manifests with unknown packages than this: one card for the repository. */
export const MANIFESTS_MAX = 10;
export const SKIPPED_SHOWN = 200;
export const FILES_SHOWN = 40;
/** More cards than this in a group: one page of rows. */
export const GROUP_PAGE_OVER = 12;

/** The label of `DONT_KNOW`, the same on every card. */
export const DONT_KNOW_LABEL = "I don't know";

const NAME = { key: "name", label: "Name", kind: "text", max: NAME_CHARS, required: true } as const satisfies FieldSpec;
const DESCRIPTION = { key: "description", label: "What it does, in one sentence", kind: "text", max: TEXT_CHARS, lines: 2 } as const satisfies FieldSpec;
const TECHNOLOGY = { key: "technology", label: "Technology", kind: "text", max: TECHNOLOGY_CHARS, hint: "Separate several with commas." } as const satisfies FieldSpec;
const LABEL = {
  key: "label",
  label: "What passes along the line",
  kind: "text",
  max: LABEL_CHARS,
  required: true,
  hint: 'For example "Sends payment requests to". Not "Uses".',
} as const satisfies FieldSpec;

export const WAYS: readonly InterviewOption[] = [
  { id: "out", label: "From this system to it" },
  { id: "in", label: "From it to this system" },
  { id: "both", label: "Both ways" },
];

// ---------------------------------------------------------------- groups

export interface GroupSpec {
  id: string;
  step: InterviewStep;
  title: string;
  /** The question of the page when the group is one page of rows. */
  page: string;
  /** Always one page of rows, however few cards it has. */
  rows?: true;
}

const LEVEL_END: readonly GroupSpec[] = [
  // Its rows ask for the description, the technology, or both.
  { id: "descriptions", step: 4, title: "Descriptions", page: "In a few words, what is each of these?", rows: true },
  { id: "labels", step: 4, title: "Lines without a label", page: "What passes along each of these lines?", rows: true },
];
/** What only BMO found: the last page of its section, so that nothing of dp's moves. */
const BMO_GROUP: GroupSpec = { id: "bmo", step: 3, title: "BMO found these too", page: "Which of these belong in the picture?", rows: true };
const STANDING_GROUP: GroupSpec = { id: "standing", step: 3, title: "What the code cannot show", page: "What the code cannot show" };

/**
 * The groups of a section, in the order asked. The key is `about`, a level, `choose` (section `c3`), or `bmo` (BMO's questions). A question that offers
 * the parts, the stores or the systems comes after the ones that ask for them, since what a person types is offered at once.
 */
export const GROUPS: Readonly<Record<"about" | "c1" | "c2" | "choose" | "c3" | "bmo", readonly GroupSpec[]>> = {
  about: [
    { id: "system", step: 1, title: "The system", page: "The system" },
    { id: "reading", step: 1, title: "What dp reads", page: "What dp reads" },
  ],
  c1: [
    { id: "systems", step: 2, title: "Outside systems in the code", page: "Which of these does the system use?" },
    { id: "hosts", step: 2, title: "Addresses dp does not know", page: "What is behind each of these addresses?" },
    { id: "settings", step: 2, title: "Settings that hold an address", page: "What does each of these settings point to?" },
    { id: "unknown", step: 3, title: "Packages dp does not know", page: "What does each of these packages talk to?" },
    { id: "people", step: 3, title: "People", page: "Who are these people, and what do they do with the system?" },
    STANDING_GROUP,
    { id: "calls", step: 3, title: "Calls from outside", page: "Who calls each of these addresses?" },
    { id: "lines", step: 4, title: "Lines to outside systems", page: "What passes between the system and each of these?", rows: true },
    ...LEVEL_END,
    BMO_GROUP,
  ],
  c2: [
    { id: "shared", step: 3, title: "Parts with the same code", page: "Which of these are one container?" },
    { id: "parts", step: 2, title: "Parts you deploy", page: "Is each of these a part of the system?" },
    { id: "test-tools", step: 2, title: "Local test tools", page: "Are these only for local tests?" },
    { id: "folders", step: 2, title: "Folders that may be parts", page: "What is each of these folders?" },
    { id: "lines", step: 2, title: "Lines between the parts", page: "Is each of these a real connection?" },
    { id: "owners", step: 2, title: "Owners", page: "Who owns each of these?" },
    { id: "gaps", step: 3, title: "Missing pieces", page: "Missing pieces" },
    STANDING_GROUP,
    { id: "uses", step: 3, title: "Who uses which part", page: "Which parts does each of these people use directly?" },
    { id: "touch", step: 4, title: "Parts and outside systems", page: "Which parts talk to each of these outside systems?", rows: true },
    ...LEVEL_END,
    BMO_GROUP,
  ],
  choose: [{ id: "choose", step: 3, title: "Containers", page: "Containers" }],
  c3: [
    { id: "layers", step: 3, title: "Folders that look like layers", page: "Is each of these sets of folders one component?" },
    { id: "parts", step: 2, title: "Parts inside", page: "Is each of these folders a component?" },
    { id: "more", step: 3, title: "Parts dp did not find", page: "Parts dp did not find" },
    { id: "lines", step: 2, title: "Lines between the parts", page: "Is each of these a real connection?" },
    { id: "owners", step: 2, title: "Owners", page: "Who owns each of these?" },
    { id: "files", step: 2, title: "Files to open first", page: "Which files should a reader of each of these open first?", rows: true },
    STANDING_GROUP,
    ...LEVEL_END,
    BMO_GROUP,
  ],
  bmo: [{ id: "bmo", step: 3, title: "Questions from BMO", page: "Which of these can you answer?", rows: true }],
};

// ---------------------------------------------------------------- the words for a known service

export interface CategoryWords {
  /** In a question: "Does this system use Stripe (payments)?" */
  word: string;
  /** The prefilled description of the system or container. */
  description: string;
  /** The prefilled label of a line to it, or null: dp only offers `offers`. */
  label: string | null;
  offers?: readonly string[];
}

/** By `KnownService.category`. Read it through `categoryWords`: the category of an entry in intake.json is free text. */
export const CATEGORY_WORDS: Readonly<Record<string, CategoryWords>> = {
  payments: { word: "payments", description: "Payments service", label: "Sends payment requests to" },
  identity: { word: "sign-in", description: "Sign-in service", label: "Signs users in with" },
  email: { word: "email", description: "Email service", label: "Sends email through" },
  sms: { word: "text messages", description: "Text message service", label: "Sends text messages through" },
  analytics: { word: "usage analytics", description: "Usage analytics service", label: "Sends usage data to" },
  search: { word: "search", description: "Search engine", label: "Searches" },
  maps: { word: "maps", description: "Maps service", label: "Gets maps and addresses from" },
  llm: { word: "language model", description: "Language model service", label: "Sends prompts to" },
  "feature-flags": { word: "feature flags", description: "Feature flag service", label: "Reads feature flags from" },
  monitoring: { word: "monitoring", description: "Monitoring service", label: "Sends metrics to" },
  "error-tracking": { word: "error tracking", description: "Error tracking service", label: "Reports errors to" },
  database: { word: "database", description: "Database", label: "Reads from and writes to" },
  cache: { word: "cache", description: "Cache", label: "Reads from and writes to" },
  queue: { word: "message queue", description: "Message queue", label: null, offers: ["Publishes messages to", "Takes messages from"] },
  "object-storage": { word: "file storage", description: "File storage", label: "Stores files in" },
};
/** The category stored for a package a person described without saying what kind of service it is (`c1:dep`, "Know this package"). */
export const OTHER_CATEGORY = "other";

/** The words of any category. One dp does not know is its own word and gives no description and no label. */
export function categoryWords(category: string): CategoryWords {
  if (Object.hasOwn(CATEGORY_WORDS, category)) return CATEGORY_WORDS[category]!;
  const word = category.replace(/\s+/g, " ").trim().slice(0, 60);
  return { word: !word || word === OTHER_CATEGORY ? "another service" : word, description: "", label: null };
}

/** The prefilled label of a line dp knows no category for but sees a call on: an http address in a compose file, an import at C3. */
export const CALLS_LABEL = "Calls";
/** The prefilled label of a line in from a webhook's caller. */
export const WEBHOOK_LABEL = "Sends events to";
/** "Starts after" in a compose file is taken for a call only when the other service is one of these (`archType`): nobody waits for a database without using it. */
export const BACKED_START_KINDS: ReadonlySet<string> = new Set(["database", "cache", "queue", "storage"]);

/** Folder names that are layers, not features, compared in lower case. Two or more beside each other make a `c3:layers` card. */
export const LAYER_NAMES: ReadonlySet<string> = new Set([
  "controllers",
  "controller",
  "services",
  "service",
  "repositories",
  "repository",
  "handlers",
  "routes",
  "models",
  "model",
  "views",
  "dao",
  "dto",
  "entities",
  "middleware",
]);

/** Folder names that say nothing of what is in them, compared in lower case. The folder above says more. */
export const EMPTY_NAMES: ReadonlySet<string> = new Set(["src", "lib", "app", "main", "source", "code", "pkg"]);

/** A setting whose name ends in one of these holds an address (`c1:var`). */
export const ADDRESS_ENDINGS: readonly string[] = ["URL", "URI", "HOST", "ENDPOINT", "DSN"];
/** Not asked: the system's own address (the whole name)... */
export const OWN_ADDRESS_NAMES: ReadonlySet<string> = new Set([
  "HOST",
  "HOSTNAME",
  "URL",
  "BASE_URL",
  "APP_URL",
  "APP_HOST",
  "SITE_URL",
  "ROOT_URL",
  "PUBLIC_URL",
  "SERVER_HOST",
  "SERVER_URL",
  "BIND_HOST",
  "LISTEN_HOST",
]);
/** ...and the stores, which C2 asks about (the part of the name before the first "_"). */
export const STORE_NAME_STARTS: ReadonlySet<string> = new Set([
  "DATABASE",
  "DB",
  "POSTGRES",
  "POSTGRESQL",
  "PG",
  "MYSQL",
  "MARIADB",
  "MONGO",
  "MONGODB",
  "REDIS",
  "CACHE",
  "MEMCACHED",
  "KAFKA",
  "RABBITMQ",
  "AMQP",
  "QUEUE",
  "BROKER",
]);

/** The people of `about:users`: the ticks that open a `c1:person:<key>` card, and the name dp prefills. */
export const PEOPLE: Readonly<Record<string, { name: string; words: string }>> = {
  customers: { name: "Customer", words: "customers" },
  staff: { name: "Staff member", words: "staff and admins" },
  developers: { name: "Developer", words: "developers" },
};
/** The tick of `about:users` that opens `c1:callers`. */
export const OTHER_SYSTEMS = "systems";

// ---------------------------------------------------------------- the families

export const FAMILY_KEYS = [
  "about:name",
  "about:purpose",
  "about:users",
  "about:repos",
  "about:own-system",
  "about:runtime",
  "about:depth",
  "about:owner",
  "about:glossary",
  "about:audience",
  "about:material",
  "about:closed",
  "about:folders",
  "about:exclude",
  "c1:system",
  "c1:host",
  "c1:var",
  "c1:deps",
  "c1:dep",
  "c1:webhook",
  "c1:callers",
  "c1:person",
  "c1:~line",
  "c2:shared",
  "c2:part",
  "c2:root",
  "c2:folder",
  "c2:line",
  "c2:from",
  "c2:uses",
  "c2:touch",
  "c3:choose",
  "c3:layers",
  "c3:part",
  "c3:line",
  "c3:~files",
  "~owner",
  "~about",
  "~label",
  "standing",
  "bmo:object",
  "bmo:line",
  "check:",
] as const;
export type FamilyKey = (typeof FAMILY_KEYS)[number];

/** A family of section `about` whose answer goes to a field of intake.json. */
const about = (f: Pick<CardFamily, "key" | "fields" | "choices"> & { question: string; why: string; group?: string; compare?: CardFamily["compare"]; checklist?: boolean }): CardFamily => ({
  key: f.key,
  id: f.key,
  level: null,
  group: f.group ?? "system",
  basis: "person",
  backed: "never",
  variants: { only: { question: f.question, why: f.why, choices: f.choices.map((c) => c.key) } },
  fields: f.fields,
  choices: f.choices,
  checklist: f.checklist ?? true,
  compare: f.compare ?? "never",
  reaches: false,
});

const ABOUT: readonly CardFamily[] = [
  about({
    key: "about:name",
    question: "What is the system called?",
    why: "It is the name of the box everything else is drawn in.",
    fields: [NAME],
    choices: [{ key: "set", label: "Use this name", writes: ["intake"] }],
  }),
  about({
    key: "about:purpose",
    question: "What is it for, in one sentence?",
    why: "It becomes the description of the system, so a new reader knows what they look at.",
    fields: [{ key: "purpose", label: "What it is for", kind: "text", max: TEXT_CHARS, lines: 2, required: true }],
    choices: [{ key: "set", label: "Save", writes: ["intake"] }],
  }),
  about({
    key: "about:users",
    question: "Who uses it?",
    why: "Code does not say who is on the other side of the screen. dp asks one question more for each you tick.",
    fields: [],
    choices: [
      {
        key: "set",
        label: "These use it",
        writes: ["plan"],
        opens: ["c1:person", "c1:callers"],
        fields: [
          {
            key: "who",
            label: "Who uses it",
            kind: "ticks",
            required: true,
            typed: "Someone else",
            max: 60,
            options: [
              { id: "customers", label: "Customers or the public" },
              { id: "staff", label: "Staff or admins" },
              { id: OTHER_SYSTEMS, label: "Other systems" },
              { id: "developers", label: "Developers" },
            ],
          },
        ],
      },
      { key: "nobody", label: "Nobody: it runs on its own", writes: ["plan"] },
    ],
  }),
  about({
    key: "about:repos",
    question: "Is this code the whole system, or one repository of several?",
    why: "What lives in another repository would look like an outside system.",
    fields: [],
    choices: [
      { key: "whole", label: "The whole system", writes: ["intake"] },
      {
        key: "several",
        label: "One of several",
        writes: ["intake"],
        fields: [{ key: "repos", label: "The other repositories", kind: "text", max: LIST_CHARS, lines: 4, required: true, hint: "One on each line: its name, and what it holds." }],
      },
    ],
  }),
  about({
    key: "about:own-system",
    question: "Which system of the model does this code belong to?",
    why: "The model has more than one system of your own, and none has the name you gave.",
    fields: [],
    choices: [
      { key: "pick", label: "This one", writes: ["plan"], fields: [{ key: "system", label: "System", kind: "pick", fill: "own-systems", required: true }] },
      { key: "new", label: "None of them: it is a new system", writes: ["plan"] },
    ],
  }),
  about({
    key: "about:runtime",
    question: "Where does it run?",
    why: "The code can hold files for several places, and does not say which one is real.",
    fields: [],
    choices: [
      { key: "cloud", label: "In a cloud", writes: ["intake"], fields: [{ key: "where", label: "Which one, and what of it", kind: "text", max: TEXT_CHARS }] },
      { key: "own", label: "On our own servers", writes: ["intake"], fields: [{ key: "where", label: "Where, or on what", kind: "text", max: TEXT_CHARS }] },
      { key: "laptop", label: "Only on a laptop or desktop", writes: ["intake"] },
    ],
  }),
  about({
    key: "about:depth",
    question: "How much detail do you want first?",
    why: "You can go deeper later. dp asks only about the levels you pick.",
    fields: [],
    choices: [
      { key: "c1", label: "People and systems", hint: "One box for your system, and what is around it.", writes: ["intake"] },
      { key: "c2", label: "Plus the parts you deploy", hint: "The applications, databases and queues inside the box.", writes: ["intake"] },
      { key: "c3", label: "Plus the parts inside them", hint: "The components inside each application you choose.", writes: ["intake"] },
    ],
  }),
  about({
    key: "about:owner",
    question: "Which team owns it?",
    why: "It shows on the system, and on every part with no owner of its own.",
    fields: [{ key: "owner", label: "Team or person", kind: "text", max: NAME_CHARS, required: true }],
    choices: [{ key: "set", label: "Save", writes: ["intake"] }],
  }),
  about({
    key: "about:glossary",
    question: "Which words in this code mean something special?",
    why: 'A reader from another team, and BMO, would guess them wrong ("book" as a ledger, for example).',
    fields: [],
    choices: [
      {
        key: "set",
        label: "These words",
        writes: ["intake"],
        fields: [
          {
            key: "terms",
            label: "Words",
            kind: "rows",
            required: true,
            max: ROWS_MAX,
            columns: [
              { key: "term", label: "Word", max: 100, required: true },
              { key: "means", label: "What it means", max: TEXT_CHARS, required: true },
            ],
          },
        ],
      },
      { key: "none", label: "None", writes: [] },
    ],
  }),
  about({
    key: "about:audience",
    question: "Who will read the diagrams?",
    why: "It decides how much a name or a label has to explain.",
    fields: [{ key: "audience", label: "Readers", kind: "text", max: TEXT_CHARS, required: true, hint: "For example: new developers, and the security team." }],
    choices: [{ key: "set", label: "Save", writes: ["intake"] }],
  }),
  about({
    key: "about:material",
    question: "Is there something else dp should know about: decisions, older diagrams, pages about the system?",
    why: "Add it as a note or a file below. It is kept with the interview, for the next reader and for BMO. dp never uses it as proof of anything.",
    fields: [],
    choices: [
      { key: "yes", label: "Yes, I added it below", writes: [] },
      { key: "none", label: "No", writes: [] },
    ],
    checklist: false,
  }),
  about({
    key: "about:closed",
    group: "reading",
    question: "Is there anything dp and BMO must never open, such as secrets or customer data?",
    why: "Files named like secrets are closed already. To take an entry away again, use Advanced on the Import page.",
    fields: [],
    choices: [
      { key: "no", label: "Nothing else", writes: [] },
      {
        key: "yes",
        label: "Yes, never open these",
        writes: ["intake"],
        fields: [{ key: "globs", label: "Files and folders", kind: "text", max: LIST_CHARS, lines: 4, required: true, hint: "One on each line, for example clients/ or **/*.dump." }],
      },
    ],
  }),
  about({
    key: "about:folders",
    group: "reading",
    question: "dp kept these folders out of the components because of their names. Is that right?",
    why: "Tests, documents and examples are usually not parts of the system. dp still reads what is in them.",
    fields: [
      {
        key: "folders",
        label: "Folders",
        kind: "each",
        fill: "skipped",
        value: "keep",
        options: [
          { id: "keep", label: "Keep out of the components" },
          { id: "back", label: "Add back" },
          { id: "leave", label: "Leave out completely" },
        ],
      },
    ],
    choices: [{ key: "set", label: "Save", writes: ["intake", "plan"] }],
    compare: "items",
  }),
  about({
    key: "about:exclude",
    group: "reading",
    question: "Is there a folder dp should leave out completely?",
    why: "For example an old copy, or someone else's code. dp then neither reads nor counts it. To take an entry away again, use Advanced on the Import page.",
    fields: [],
    choices: [
      { key: "no", label: "No", writes: [] },
      {
        key: "yes",
        label: "Yes, leave these out",
        writes: ["intake"],
        fields: [{ key: "folders", label: "Folders", kind: "text", max: LIST_CHARS, lines: 4, required: true, hint: "One on each line, for example legacy/." }],
      },
    ],
  }),
];

const outsideChoices = (part: ChoiceSpec): readonly ChoiceSpec[] => [
  { key: "system", label: "An outside system", writes: ["object"], fields: [NAME] },
  { key: "team", label: "Another team's system", writes: ["object"], fields: [NAME] },
  part,
];

const C1: readonly CardFamily[] = [
  {
    key: "c1:system",
    id: "c1:system:<system>",
    level: "c1",
    group: "systems",
    basis: "computed",
    backed: "some",
    // {name} {word}
    variants: {
      known: {
        question: "Does this system use {name} ({word})?",
        why: "A package or an address of {name} is in the code. That does not prove it is used.",
        choices: ["yes", "rename", "no", "part"],
      },
      infra: {
        question: "Do you run {name} yourself?",
        why: "The code uses {name} ({word}). It is a part of your system when you run it, and an outside service when someone else does.",
        choices: ["part", "yes", "no"],
        labels: { part: "We run it", yes: "It is an outside service" },
      },
    },
    fields: [DESCRIPTION],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["object"] },
      { key: "rename", label: "Yes, under another name", writes: ["object"], fields: [NAME] },
      { key: "no", label: "Not used", rejects: true, writes: [] },
      { key: "part", label: "It is part of our system", rejects: true, writes: ["plan"], opens: ["c2:from"] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:host",
    id: "c1:host:<host>",
    level: "c1",
    group: "hosts",
    basis: "computed",
    backed: "never",
    // {name} {file}
    variants: {
      only: {
        question: "What is behind the address {name}?",
        why: "It is in {file}, and dp does not know it.",
        choices: ["system", "team", "part", "no"],
      },
    },
    fields: [],
    choices: [...outsideChoices({ key: "part", label: "Part of our own system", rejects: true, writes: [] }), { key: "no", label: "Not used", rejects: true, writes: [] }],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:var",
    id: "c1:var:<NAME>",
    level: "c1",
    group: "settings",
    basis: "heuristic",
    backed: "never",
    // {name} {file}
    variants: {
      only: {
        question: "What does the setting {name} point to?",
        why: "It is in {file}. Its name ends like an address, and dp keeps no value of a setting.",
        choices: ["system", "team", "part", "no"],
      },
    },
    fields: [],
    choices: [...outsideChoices({ key: "part", label: "Part of our own system", writes: [] }), { key: "no", label: "Nothing: it is not used", writes: [] }],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:deps",
    id: "c1:deps:<root folder, . or *>",
    level: "c1",
    group: "unknown",
    basis: "approximate",
    backed: "never",
    // `repository` also for the root ".". {packages} ("6 packages") {name} (the root folder) {more} (" Not shown: 12 more.", or "")
    variants: {
      folder: {
        question: "{name} uses packages dp does not know. Which of them talk to a service outside this system?",
        why: "dp knows a fixed list of services. Not on it: {packages}. Most packages are libraries: leave those unticked.{more}",
        choices: ["some", "none"],
      },
      repository: {
        question: "The code uses packages dp does not know. Which of them talk to a service outside this system?",
        why: "dp knows a fixed list of services. Not on it: {packages}. Most packages are libraries: leave those unticked.{more}",
        choices: ["some", "none"],
      },
    },
    fields: [],
    choices: [
      {
        key: "some",
        label: "The ticked ones; the others are libraries",
        writes: ["plan"],
        opens: ["c1:dep"],
        fields: [{ key: "items", label: "Packages", kind: "ticks", fill: "packages", required: true }],
      },
      { key: "none", label: "None: all are libraries", writes: ["plan"] },
    ],
    checklist: true,
    compare: "items",
    reaches: false,
  },
  {
    key: "c1:dep",
    id: "c1:dep:<ecosystem>:<name>",
    level: "c1",
    group: "unknown",
    basis: "person",
    backed: "never",
    // {name}
    variants: {
      only: { question: "What does the package {name} talk to?", why: "You said that it talks to a service outside this system.", choices: ["system", "team", "part", "library"] },
    },
    fields: [],
    choices: [
      {
        key: "system",
        label: "An outside service",
        writes: ["object", "intake"],
        fields: [
          NAME,
          {
            key: "category",
            label: "What kind of service",
            kind: "pick",
            options: [...Object.entries(CATEGORY_WORDS).map(([id, w]) => ({ id, label: w.description })), { id: OTHER_CATEGORY, label: "Something else" }],
          },
          { key: "remember", label: "Next time", kind: "ticks", options: [{ id: "yes", label: "Know this package in every scan of this project" }] },
        ],
      },
      { key: "team", label: "Another team's system", writes: ["object"], fields: [NAME] },
      { key: "part", label: "Part of our own system", writes: [] },
      { key: "library", label: "Nothing: it is a library after all", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:webhook",
    id: "c1:webhook:<route>",
    level: "c1",
    group: "calls",
    basis: "heuristic",
    backed: "never",
    // {name} (the route)
    variants: {
      only: { question: "Who calls the address {name} of this system?", why: "The code shows the address, not who calls it.", choices: ["system", "ours", "no"] },
    },
    fields: [],
    choices: [
      {
        key: "system",
        label: "An outside system",
        writes: ["object", "line"],
        fields: [{ key: "who", label: "Which one", kind: "pick", fill: "systems", typed: "Another one", max: NAME_CHARS, required: true }, LABEL],
      },
      { key: "ours", label: "Only our own parts", rejects: true, writes: [] },
      { key: "no", label: "Nobody: it is not used, or it is no address", rejects: true, writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:callers",
    id: "c1:callers",
    level: "c1",
    group: "calls",
    basis: "person",
    backed: "never",
    variants: { only: { question: "Which other systems call this one?", why: "You said that other systems use it. The code does not show who calls.", choices: ["some", "none"] } },
    fields: [],
    choices: [
      {
        key: "some",
        label: "These systems",
        writes: ["object", "line"],
        fields: [
          {
            key: "rows",
            label: "Systems",
            kind: "rows",
            required: true,
            max: ROWS_MAX,
            columns: [
              { key: "name", label: "System", max: NAME_CHARS, required: true },
              { key: "what", label: "What it asks for or sends", max: LABEL_CHARS, required: true },
              { key: "about", label: "What it is", max: TEXT_CHARS },
            ],
          },
        ],
      },
      { key: "none", label: "None after all", writes: [] },
    ],
    checklist: true,
    compare: "never",
    reaches: false,
  },
  {
    key: "c1:person",
    id: "c1:person:<key>",
    level: "c1",
    group: "people",
    basis: "person",
    backed: "never",
    // {words}
    variants: { only: { question: "What do the {words} do with the system?", why: "You said that they use it. Each becomes a person on the diagram.", choices: ["yes", "no"] } },
    fields: [
      { ...NAME, label: "What to call them" },
      { key: "label", label: "What they do with it", kind: "text", max: LABEL_CHARS, required: true, hint: 'For example "Order and pay in".' },
      { key: "description", label: "Who they are, in one sentence", kind: "text", max: TEXT_CHARS, lines: 2 },
    ],
    choices: [
      { key: "yes", label: "Add them", writes: ["object", "line"] },
      { key: "no", label: "Leave them out", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c1:~line",
    id: "<c1 system, host, var or dep card>~line",
    level: "c1",
    group: "lines",
    basis: "person",
    backed: "some",
    // {own} {name}
    variants: { only: { question: "What passes between {own} and {name}?", why: "A line without a label says only that there is something.", choices: ["yes", "no"] } },
    fields: [
      LABEL,
      { key: "way", label: "Direction", kind: "pick", options: WAYS, required: true },
      { key: "protocol", label: "How (HTTPS, email, files)", kind: "text", max: TECHNOLOGY_CHARS },
      {
        // Prefilled "team" when the card of the other side was answered "Another team's system".
        key: "owner",
        label: "Who owns the other side",
        kind: "pick",
        options: [
          { id: "ours", label: "Our team" },
          { id: "team", label: "Another team here" },
          { id: "vendor", label: "A vendor" },
        ],
      },
      {
        key: "contract",
        label: "Can we change what is agreed between the two",
        kind: "pick",
        hint: "Kept with the interview: the model has no field for it.",
        options: [
          { id: "yes", label: "Yes" },
          { id: "no", label: "No" },
        ],
      },
    ],
    choices: [
      { key: "yes", label: "Add the line", writes: ["line", "value"] },
      { key: "no", label: "No line", writes: [] },
    ],
    checklist: false,
    compare: "of",
    reaches: true,
  },
];

const WHICH_CONTAINER = { key: "which", label: "Which container", kind: "pick", fill: "containers", required: true } as const satisfies FieldSpec;
const LINE_CHOICES: readonly ChoiceSpec[] = [
  { key: "yes", label: "Yes", writes: ["line"] },
  { key: "no", label: "Not a real connection", writes: [] },
  { key: "turn", label: "Yes, but the other way round", writes: ["line"] },
];

const C2: readonly CardFamily[] = [
  {
    key: "c2:shared",
    id: "c2:shared:<folder, or image:<image>>",
    level: "c2",
    group: "shared",
    basis: "heuristic",
    backed: "never",
    // {list} {name} (the folder or image)
    variants: {
      folder: {
        question: "{list} run from the same code. Are they one container?",
        why: "They share the folder {name}. A web part and its workers are often started from one build, but each runs on its own.",
        choices: ["each", "one"],
      },
      top: {
        question: "{list} run from the same code. Are they one container?",
        why: "They share the top folder. A web part and its workers are often started from one build, but each runs on its own.",
        choices: ["each", "one"],
      },
      image: {
        question: "{list} run from the same code. Are they one container?",
        why: "They share the image {name}. A web part and its workers are often started from one build, but each runs on its own.",
        choices: ["each", "one"],
      },
    },
    fields: [],
    choices: [
      { key: "each", label: "No: each is a container of its own", writes: ["plan"], opens: ["c2:part"] },
      // Rejects every service of the card but the one that stays, which then gets its own card.
      {
        key: "one",
        label: "Yes: one container",
        rejects: true,
        writes: ["plan"],
        opens: ["c2:part"],
        fields: [{ key: "keep", label: "Which one stays", kind: "pick", fill: "services", required: true }],
      },
    ],
    checklist: true,
    compare: "of",
    reaches: false,
  },
  {
    key: "c2:part",
    id: "c2:<key>",
    level: "c2",
    group: "parts",
    basis: "computed",
    backed: "some",
    // {name} {file} {other} {image}; {what}: the name, with the image in brackets when it has one
    variants: {
      plain: {
        question: "Is {name} a part you deploy on its own?",
        why: "dp found it in {file}. It would become a container.",
        choices: ["yes", "rename", "library", "same"],
        labels: { library: "No, it is not a part of its own" },
      },
      // A compose service with a ready-made image and no build folder: a database, or someone else's program.
      image: {
        question: "Does {name} ({image}) belong to this system?",
        why: "{file} starts it from a ready-made image, so its code is not here. It would become a container.",
        choices: ["yes", "rename", "no", "same"],
      },
      twin: {
        question: "{name} has the same folder as {other}. Are they the same part?",
        why: "dp found {name} in {file}.",
        choices: ["same", "yes", "library"],
        labels: { same: "The same part", yes: "Two parts" },
        fieldsOn: "yes",
      },
      dev: {
        question: "{what} looks like a local test tool. Leave it out?",
        why: "It is in {file}. Tools for a developer's machine are usually not on the diagram.",
        choices: ["no", "yes"],
        labels: { no: "Leave it out", yes: "No, it is a part of the system" },
        fieldsOn: "yes",
      },
    },
    // `provider` only on a database, a cache, a queue, a search engine or a file storage.
    fields: [
      TECHNOLOGY,
      DESCRIPTION,
      { key: "provider", label: "Who runs it", kind: "text", max: NAME_CHARS, hint: "Leave it empty when you run it yourself. Else name the provider: it is added to the technology." },
    ],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["object"] },
      { key: "rename", label: "Yes, under another name", writes: ["object"], fields: [NAME] },
      { key: "library", label: "No, it is a library", rejects: true, writes: [] },
      { key: "same", label: "It is the same as another container", rejects: true, writes: [], fields: [WHICH_CONTAINER] },
      { key: "no", label: "Not part of the system", rejects: true, writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:root",
    id: "c2:ask:root",
    level: "c2",
    group: "parts",
    basis: "heuristic",
    backed: "never",
    // {files} (source files)
    variants: {
      only: {
        question: "dp found no file that says how this code is run. What is it?",
        why: "dp sees {files}, and no build file, compose file or package that says what is started. So it cannot tell the parts apart.",
        choices: ["one", "several", "library"],
      },
    },
    fields: [],
    choices: [
      { key: "one", label: "One program", writes: ["object"], fields: [NAME, TECHNOLOGY, DESCRIPTION] },
      {
        key: "several",
        label: "Several programs",
        writes: ["object"],
        fields: [
          {
            key: "rows",
            label: "Programs",
            kind: "rows",
            required: true,
            max: ROWS_MAX,
            columns: [
              { key: "name", label: "Name", max: NAME_CHARS, required: true },
              { key: "path", label: "Its folder or file", max: 1000, required: true },
              { key: "technology", label: "Technology", max: TECHNOLOGY_CHARS },
              { key: "about", label: "What it does", max: TEXT_CHARS },
            ],
          },
        ],
      },
      { key: "library", label: "A library that other code uses", hint: "dp adds it as one box, so that you can still look inside.", writes: ["object"], fields: [NAME, TECHNOLOGY, DESCRIPTION] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:folder",
    id: "c2:folder:<folder, or .>",
    level: "c2",
    group: "folders",
    basis: "computed",
    backed: "never",
    // {name} {files}
    variants: {
      only: {
        question: "{name} has {files} and belongs to no part. What is it?",
        why: "No file says how it is run, so it would be missing from the diagrams.",
        choices: ["own", "part", "no"],
      },
      top: {
        question: "The top folder itself has {files} and belongs to no part. What is it?",
        why: "No file says how it is run, so it would be missing from the diagrams.",
        choices: ["own", "part", "no"],
      },
      // A package in the folder of another part. {other} (that part) {file} (its build file). "part" has no `which` here: the
      // part is `CardProposal.on`, and what that one's code paths cover already is settled by the answer alone.
      package: {
        question: "{name} has its own build file inside {other}. What is it?",
        why: "dp found {file}, and nothing there says that it runs on its own. Until you say so, it counts as a piece of {other}.",
        choices: ["part", "own", "no"],
        labels: { part: "A piece of {other}" },
      },
    },
    fields: [],
    choices: [
      { key: "own", label: "A part of its own", writes: ["object"], fields: [NAME, TECHNOLOGY, DESCRIPTION] },
      { key: "part", label: "It belongs to another part", writes: ["value"], fields: [WHICH_CONTAINER] },
      { key: "no", label: "Not part of the system", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:line",
    id: "c2:line:<key>><key, or system:<system>>",
    level: "c2",
    group: "lines",
    basis: "approximate",
    backed: "some",
    // {a} {b} {file} {variable}
    variants: {
      starts: { question: "Does {a} talk to {b}?", why: "{file} says that {a} starts after {b}. That is only a start order.", choices: ["yes", "no", "turn"] },
      setting: { question: "Does {a} talk to {b}?", why: "{file} gives {a} the address of {b} in {variable}.", choices: ["yes", "no", "turn"] },
      package: { question: "Does {a} talk to {b}?", why: "A package or an address of {b} is in the folder of {a} ({file}).", choices: ["yes", "no", "turn"] },
    },
    fields: [LABEL],
    choices: LINE_CHOICES,
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:from",
    id: "c2:from:<system>",
    level: "c2",
    group: "gaps",
    basis: "person",
    backed: "never",
    // {name}
    variants: { only: { question: "You said that {name} is part of your system. Is it a container of its own?", why: "The code uses it, and no file says how it is run.", choices: ["yes", "no"] } },
    fields: [NAME, TECHNOLOGY],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["object"] },
      { key: "no", label: "No, it is inside another part", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:uses",
    id: "c2:uses:<model ID of a person>",
    level: "c2",
    group: "uses",
    basis: "person",
    backed: "never",
    // {name}
    variants: { only: { question: "Which parts are used directly by {name}?", why: "The model says that they use the system, not where they come in.", choices: ["parts", "none"] } },
    fields: [],
    choices: [
      { key: "parts", label: "These parts", writes: ["line"], fields: [{ key: "parts", label: "Parts", kind: "ticks", fill: "containers", required: true }, LABEL] },
      { key: "none", label: "None of them directly", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c2:touch",
    id: "c2:touch:<model ID of an outside system>",
    level: "c2",
    group: "touch",
    basis: "person",
    backed: "never",
    // {name}. `back` only when the model has a line each way.
    variants: {
      only: {
        question: "Which parts talk to {name}?",
        why: "The model has a line between the system and {name}, but not which part it is. A part is ticked already when dp found a sign of {name} in its files.",
        choices: ["parts", "none"],
      },
      // `c2:line` cards ask which parts talk to it, and the model has a line from it as well: only that direction is asked here.
      calls: {
        question: "Which parts does {name} call, or send something to?",
        why: "The model has a line from {name} to the system, but not which part takes it. A part is ticked already when dp found a sign of {name} in its files.",
        choices: ["parts", "none"],
        labels: { parts: "It calls these parts", none: "It calls none of them directly" },
      },
    },
    fields: [],
    choices: [
      {
        key: "parts",
        label: "These parts",
        writes: ["line"],
        fields: [
          { key: "parts", label: "Parts", kind: "ticks", fill: "containers", required: true },
          LABEL,
          { key: "back", label: "What passes the other way", kind: "text", max: LABEL_CHARS, hint: "Leave it empty when nothing does." },
        ],
      },
      { key: "none", label: "None of them directly", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
];

const C3: readonly CardFamily[] = [
  {
    key: "c3:choose",
    id: "c3:ask:choose",
    level: "c3",
    group: "choose",
    basis: "person",
    backed: "never",
    variants: {
      only: {
        question: "Which containers do you want to look inside?",
        why: "dp asks about the parts of each one you tick, one container at a time. You can tick more later.",
        choices: ["set", "none"],
      },
    },
    fields: [],
    choices: [
      { key: "set", label: "Look inside these", writes: ["plan"], fields: [{ key: "containers", label: "Containers", kind: "ticks", fill: "containers-with-code", required: true }] },
      { key: "none", label: "None for now", writes: ["plan"] },
    ],
    checklist: false,
    compare: "items",
    reaches: false,
  },
  {
    key: "c3:layers",
    id: "c3:layers:<parent folder, or .>",
    level: "c3",
    group: "layers",
    basis: "heuristic",
    backed: "never",
    // {list}
    variants: {
      only: {
        question: "{list} look like layers. Is each of them a component?",
        why: "Folders named after a technical layer often hold one slice of every feature, so a box for each says little.",
        choices: ["apart", "one", "feature"],
      },
    },
    fields: [],
    choices: [
      { key: "apart", label: "Yes, keep them apart", writes: ["plan"], opens: ["c3:part"] },
      { key: "one", label: "No, together they are one component", writes: ["object"], fields: [NAME, DESCRIPTION] },
      // A folder no row covers keeps a card of its own.
      {
        key: "feature",
        label: "No, group the files by feature",
        writes: ["object"],
        opens: ["c3:part"],
        fields: [
          {
            key: "rows",
            label: "Features",
            kind: "rows",
            required: true,
            max: ROWS_MAX,
            columns: [
              { key: "name", label: "Component", max: NAME_CHARS, required: true },
              { key: "paths", label: "Its files and folders, separated by commas", max: 2000, required: true },
              { key: "about", label: "What it does", max: TEXT_CHARS },
            ],
          },
        ],
      },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c3:part",
    id: "c3:<folder>",
    level: "c3",
    group: "parts",
    basis: "heuristic",
    backed: "always",
    // {name} (the name dp would give it) {container} {folder} {files} {more} (those in folders below it that are no component; "" for none)
    variants: {
      only: {
        question: "Is {name} a part of its own in {container}?",
        why: "The folder {folder} has {files}{more}. dp takes each such folder for a part.",
        choices: ["yes", "rename", "part", "no"],
      },
    },
    fields: [TECHNOLOGY, DESCRIPTION],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["object"] },
      { key: "rename", label: "Yes, under another name", writes: ["object"], fields: [NAME] },
      {
        key: "part",
        label: "It belongs to another component",
        rejects: true,
        writes: ["value"],
        fields: [{ key: "which", label: "Which component", kind: "pick", fill: "components", required: true }],
      },
      { key: "no", label: "Not a component", rejects: true, writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c3:line",
    id: "c3:line:<folder>><folder>",
    level: "c3",
    group: "lines",
    basis: "approximate",
    backed: "always",
    // {a} {b} {imports} ("2 imports": a file that imports two files of the folder counts twice) {file} (the first)
    variants: { only: { question: "Does {a} call {b}?", why: "dp reads imports by their pattern. It found {imports} of {b} in {a}, first in {file}.", choices: ["yes", "no", "turn"] } },
    fields: [LABEL],
    choices: LINE_CHOICES,
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "c3:~files",
    id: "<c3 card, or el:<component>>~files",
    level: "c3",
    group: "files",
    basis: "person",
    backed: "never",
    // {name}
    variants: { only: { question: "Which files should a reader of {name} open first?", why: "They are kept as its key code, so the next person does not search.", choices: ["set", "none"] } },
    fields: [],
    choices: [
      { key: "set", label: "These", writes: ["value"], fields: [{ key: "code", label: "Files, and names in them", kind: "keyCode", max: KEY_CODE_PER_CARD, required: true }] },
      { key: "none", label: "None in particular", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
];

const ANY: readonly CardFamily[] = [
  {
    key: "~owner",
    id: "<c2 or c3 card, or el:<element>>~owner",
    level: "any",
    group: "owners",
    basis: "computed",
    backed: "always",
    // {name} {owner} {pattern} {file}
    variants: { only: { question: "Is {owner} the owner of {name}?", why: "{file} gives {pattern} to them.", choices: ["yes", "other", "keep"] } },
    fields: [],
    choices: [
      { key: "yes", label: "Yes", writes: ["value"] },
      { key: "other", label: "Another owner", writes: ["value"], fields: [{ key: "owner", label: "Owner", kind: "text", max: NAME_CHARS, required: true }] },
      { key: "keep", label: "Leave the owner as it is", writes: [] },
    ],
    checklist: true,
    compare: "of",
    reaches: true,
  },
  {
    key: "~about",
    id: "<any object card, or el:<element>>~about",
    level: "any",
    group: "descriptions",
    basis: "person",
    backed: "never",
    // {name}. `technology` only at C2 and C3 where it is empty; `description` only where it is empty.
    variants: {
      only: { question: "In one sentence, what does {name} do?", why: "A box with no description helps only the people who know it already.", choices: ["set"] },
      technology: { question: "What is {name} built with?", why: "The technology stands on the box, below the name.", choices: ["set"] },
    },
    fields: [DESCRIPTION, TECHNOLOGY],
    choices: [{ key: "set", label: "Save", writes: ["value"] }],
    checklist: false,
    compare: "of",
    reaches: true,
  },
  {
    key: "~label",
    id: "rel:<relationship ID>~label",
    level: "any",
    group: "labels",
    basis: "person",
    backed: "never",
    // {a} {b}
    variants: { only: { question: "What passes from {a} to {b}?", why: 'The line has no label, or only "Uses".', choices: ["set", "keep"] } },
    fields: [LABEL],
    choices: [
      { key: "set", label: "Save", writes: ["value"] },
      { key: "keep", label: "Leave it as it is", writes: [] },
    ],
    checklist: false,
    compare: "of",
    reaches: true,
  },
  {
    // The wording, fields and choices of each are in STANDING (interviewBank.ts): `choiceOf` and `standingOf` look there.
    key: "standing",
    id: "c1:ask:<key>, c2:ask:<key>, c3:ask:<container ID>:<key>",
    level: "any",
    group: "standing",
    basis: "person",
    backed: "never",
    variants: {},
    fields: [],
    choices: [],
    checklist: true,
    compare: "never",
    reaches: false,
  },
];

/** dp did not find it, so there is nothing of the code behind the proposal. */
const NOT_DPS = "dp did not find this itself. BMO can be wrong, so check it first.";
const UNSURE = "BMO is not sure about this one, and dp did not find it itself. Check it first.";
/** Nothing of BMO's stays with a "No" or an "I don't know": interview.json is in git. */
const ANSWERED = 'You answered this before. To see again what BMO said, pick "Not answered" and save.';

/** What comes from BMO (Wave 15b). The cards are made in interviewBmoCards.ts. */
const BMO: readonly CardFamily[] = [
  {
    key: "bmo:object",
    id: "bmo:<c1, c2 or c3:<container ID>>:object:<slug>",
    level: "any",
    group: "bmo",
    basis: "bmo",
    backed: "never",
    // {what} ("part", "outside system") {name} (BMO's). `answered`: the slug of its ID is all that is left of it.
    variants: {
      only: { question: 'BMO found the {what} "{name}". Is it part of the picture?', why: NOT_DPS, choices: ["yes", "no"] },
      unsure: { question: 'BMO found the {what} "{name}". Is it part of the picture?', why: UNSURE, choices: ["yes", "no"] },
      answered: { question: 'BMO found "{name}". Is it part of the picture?', why: ANSWERED, choices: ["no"] },
    },
    fields: [],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["object"], fields: [NAME, DESCRIPTION, TECHNOLOGY] },
      { key: "no", label: "No", writes: [] },
    ],
    checklist: true,
    compare: "never",
    reaches: true,
  },
  {
    key: "bmo:line",
    id: "bmo:<c1, c2 or c3:<container ID>>:line:<end>><end>",
    level: "any",
    group: "bmo",
    basis: "bmo",
    backed: "never",
    // {a} {b}
    variants: {
      only: { question: 'BMO found a line from "{a}" to "{b}". Is it right?', why: NOT_DPS, choices: ["yes", "no"] },
      unsure: { question: 'BMO found a line from "{a}" to "{b}". Is it right?', why: UNSURE, choices: ["yes", "no"] },
      answered: { question: 'BMO found a line from "{a}" to "{b}". Is it right?', why: ANSWERED, choices: ["no"] },
    },
    fields: [],
    choices: [
      { key: "yes", label: "Yes, add it", writes: ["line"], fields: [LABEL, TECHNOLOGY] },
      { key: "no", label: "No", writes: [] },
    ],
    checklist: true,
    compare: "never",
    reaches: true,
  },
  {
    // An item of the checklist, answered there: its answer is never in interview.json.
    key: "check:",
    id: "check:<item ID>",
    level: null,
    group: "bmo",
    basis: "bmo",
    backed: "never",
    // {text}
    variants: {
      question: { question: "{text}", why: "BMO asked this when it looked at the code. Your answer goes on the checklist, and BMO reads it the next time you ask.", choices: ["answer"] },
      assumption: {
        question: "BMO assumed: {text}",
        why: "BMO took this for true when it looked at the code. Your answer goes on the checklist, and BMO reads it the next time you ask.",
        choices: ["yes", "no"],
      },
    },
    fields: [],
    choices: [
      { key: "answer", label: "My answer", writes: [], fields: [{ key: "text", label: "My answer", kind: "text", max: ANSWER_MAX, lines: 3, required: true }] },
      { key: "yes", label: "That is right", writes: [] },
      { key: "no", label: "That is not right", writes: [], fields: [{ key: "text", label: "What is right", kind: "text", max: ANSWER_MAX, lines: 3 }] },
    ],
    checklist: false,
    compare: "never",
    reaches: false,
  },
];

const BY_KEY = new Map<FamilyKey, CardFamily>([...ABOUT, ...C1, ...C2, ...C3, ...ANY, ...BMO].map((f) => [f.key, f]));
/** Every family, in the order of `FAMILY_KEYS`. */
export const FAMILIES: readonly CardFamily[] = FAMILY_KEYS.map((k) => BY_KEY.get(k)!);
export const family = (key: FamilyKey): CardFamily => BY_KEY.get(key)!;

/** "1 source file", "14 source files": a count with its word, for `{files}`, `{packages}` and `{imports}`. English adds an s to every word used here. */
export const counted = (n: number, word: string): string => `${n} ${n === 1 ? word : `${word}s`}`;

/** A new element's ID from its base (dp's own name for it): its slug, at most 78 characters, and still a slug after the cut, so that "-2" fits behind it. */
export const idFrom = (base: string): string => slugify(base).slice(0, 78).replace(/-$/, "");

/**
 * What stands for a name where two names are compared, and in a key: its slug. A slug says nothing of a name in another alphabet
 * (each becomes "element"), so such a name stands as it is written, letter case and spaces aside.
 */
export const nameSlug = (name: string): string => (!/[^\x20-\x7e]/.test(name) && /[a-z0-9]/i.test(name) ? slugify(name) : name.replace(/\s+/g, " ").trim().toLowerCase());

/**
 * The key in `InterviewFile.made` of a row, by its name. With `card:` in front it is what lists and lines call the thing, from the
 * answer on. The marks that end a part of an ID do not stay in it: a name in another alphabet can hold them.
 */
export const rowKey = (card: string, name: string): string => `${card}#${nameSlug(name).replace(/[#/>~]/g, "-")}`;
/** The same for a ticked file: its name depends on what else is ticked, so its path stands there. */
export const fileKey = (card: string, file: string): string => `${card}#${file}`;

/** What a `rowKey` or a `fileKey` says of the thing: "server" of "c3:ask:shop:missing#server". null for the ID of a card. */
export const rowIn = (key: string): string | null => (/^c[123]:(?:ask:[^#]*|callers)#(.+)$/s.exec(key) ?? /^c3:layers:.*#([^#/]+)$/s.exec(key))?.[1] ?? null;

/** The card whose row it is: "c3:ask:shop:missing" of the same. null for the ID of a card. */
export const rowCard = (key: string): string | null => {
  const row = rowIn(key);
  return row === null ? null : key.slice(0, -row.length - 1);
};

// ---------------------------------------------------------------- card IDs

/** Writes a card ID. `familyOf` reads each of them back. */
export const cardIds = {
  system: (system: string) => `c1:system:${system}`,
  host: (host: string) => `c1:host:${host}`,
  variable: (name: string) => `c1:var:${name}`,
  /** `*`: one card for the repository. */
  packages: (root: string) => `c1:deps:${root}`,
  package: (ecosystem: ScanEcosystem, name: string) => `c1:dep:${ecosystem}:${name}`,
  webhook: (route: string) => `c1:webhook:${route}`,
  person: (key: string) => `c1:person:${key}`,
  shared: (what: string) => `c2:shared:${what}`,
  part: (key: string) => `c2:${key}`,
  root: "c2:ask:root",
  folder: (dir: string) => `c2:folder:${dir}`,
  /** `from`, `to`: a C2 key, or `el:<ID>` for a container of main the scan did not find. `to` also `system:<system>`. */
  partLine: (from: string, to: string) => `c2:line:${from}>${to}`,
  from: (system: string) => `c2:from:${system}`,
  uses: (person: string) => `c2:uses:${person}`,
  touch: (system: string) => `c2:touch:${system}`,
  choose: "c3:ask:choose",
  layers: (parent: string) => `c3:layers:${parent}`,
  component: (folder: string) => `c3:${folder}`,
  componentLine: (from: string, to: string) => `c3:line:${from}>${to}`,
  /** An element of main in front of `~owner`, `~about` or `~files`. */
  element: (id: string) => `el:${id}`,
  line: (object: string) => `${object}~line`,
  owner: (object: string) => `${object}~owner`,
  about: (object: string) => `${object}~about`,
  files: (object: string) => `${object}~files`,
  label: (relationship: string) => `rel:${relationship}~label`,
  standing: (level: InterviewLevel, key: string, container = "") => (level === "c3" ? `c3:ask:${container}:${key}` : `${level}:ask:${key}`),
} as const;

/**
 * Writes the ID of a card that comes from BMO (Wave 15b): what BMO found and dp did not, and a question of BMO's on the checklist.
 * `readBmoId` reads each back, and gives null for one a name leaves nothing of: such a thing gets no card.
 */
export const bmoIds = {
  /** `section`: `c1`, `c2` or `c3:<container ID>`. `name`: BMO's name for the thing. */
  object: (section: string, name: string) => bmoObjectId(section, nameSlug(name)),
  /** An end: the model ID of a thing on main, `own` for our own system, and for any other the name BMO gives it, as in the ID of its own card. */
  line: (section: string, from: string, to: string) => bmoLineId(section, nameSlug(from), nameSlug(to)),
  /** `item`: the ID of the checklist item. */
  check: checkCardId,
} as const;
export { readBmoId, type BmoCardId } from "../shared/interviewIds.js";

/** The section of BMO's questions. Like `about` it has no level, and no draft is made of it. */
export const BMO_SECTION = "bmo";
/** What BMO found and dp did not. */
export const isFromBmo = (key: FamilyKey | undefined): boolean => key === "bmo:object" || key === "bmo:line";

export interface CardRef {
  family: CardFamily;
  /**
   * The parts of the ID: `object` (the card or `el:` ID before the suffix), `relationship`, `system`, `host`, `variable`, `root`,
   * `ecosystem`, `name`, `route`, `person`, `element`, `shared`, `key`, `folder`, `from`, `to`, `parent`, `container`, `section`, `slug`,
   * `item`.
   */
  parts: Readonly<Record<string, string>>;
}

const SUFFIXES: readonly [suffix: string, key: FamilyKey, on: RegExp][] = [
  ["~line", "c1:~line", /^c1:(system|host|var|dep):./],
  ["~owner", "~owner", /^(c2:|c3:|el:)./],
  ["~about", "~about", /^(c1:|c2:|c3:|el:)./],
  ["~files", "c3:~files", /^(c3:|el:)./],
];

const at = (key: FamilyKey, parts: Record<string, string> = {}): CardRef => ({ family: family(key), parts });

/** `<from>><to>`: the first ">" separates (a C2 key has none; a component folder with one gets no line card). */
function ends(key: FamilyKey, text: string): CardRef | null {
  const i = text.indexOf(">");
  return i > 0 && i < text.length - 1 ? at(key, { from: text.slice(0, i), to: text.slice(i + 1) }) : null;
}

/** The family of a card ID and its parts, or null for an ID of no family. */
export function familyOf(cardId: string): CardRef | null {
  const bmo = readBmoId(cardId);
  if (bmo?.kind === "check") return at("check:", { item: bmo.item });
  if (bmo?.kind === "object") return at("bmo:object", { section: bmo.section, slug: bmo.slug });
  if (bmo) return at("bmo:line", { section: bmo.section, from: bmo.from, to: bmo.to });
  const rel = /^rel:(.+)~label$/s.exec(cardId);
  if (rel) return at("~label", { relationship: rel[1]! });
  for (const [suffix, key, on] of SUFFIXES) {
    const object = cardId.slice(0, -suffix.length);
    if (cardId.endsWith(suffix) && on.test(object)) return at(key, { object });
  }
  if (cardId.startsWith("about:")) return BY_KEY.has(cardId as FamilyKey) ? at(cardId as FamilyKey) : null;
  if (cardId === "c1:callers") return at("c1:callers");
  const level = cardId.slice(0, 3);
  const rest = cardId.slice(3);
  if (!rest) return null;
  const i = rest.indexOf(":");
  const kind = i < 0 ? "" : rest.slice(0, i);
  const id = rest.slice(i + 1);
  if (level === "c1:") {
    if (!id || !kind) return null;
    if (kind === "system") return at("c1:system", { system: id });
    if (kind === "host") return at("c1:host", { host: id });
    if (kind === "var") return at("c1:var", { variable: id });
    if (kind === "deps") return at("c1:deps", { root: id });
    if (kind === "webhook") return at("c1:webhook", { route: id });
    if (kind === "person") return at("c1:person", { person: id });
    if (kind === "dep") {
      const j = id.indexOf(":");
      const ecosystem = id.slice(0, Math.max(j, 0));
      return (SCAN_ECOSYSTEMS as readonly string[]).includes(ecosystem) && j < id.length - 1 ? at("c1:dep", { ecosystem, name: id.slice(j + 1) }) : null;
    }
    return kind === "ask" && standing("c1", id) ? at("standing", { key: id }) : null;
  }
  if (level === "c2:") {
    if (kind === "ask") return id === "root" ? at("c2:root") : standing("c2", id) ? at("standing", { key: id }) : null;
    if (kind && id) {
      if (kind === "shared") return at("c2:shared", { shared: id });
      if (kind === "folder") return at("c2:folder", { folder: id });
      if (kind === "from") return at("c2:from", { system: id });
      if (kind === "uses") return at("c2:uses", { person: id });
      if (kind === "touch") return at("c2:touch", { element: id });
      if (kind === "line") return ends("c2:line", id);
      return null;
    }
    return kind ? null : at("c2:part", { key: rest });
  }
  if (level === "c3:") {
    if (kind === "ask") {
      if (id === "choose") return at("c3:choose");
      const j = id.lastIndexOf(":");
      const key = id.slice(j + 1);
      return j > 0 && standing("c3", key) ? at("standing", { container: id.slice(0, j), key }) : null;
    }
    if (kind === "layers" && id) return at("c3:layers", { parent: id });
    if (kind === "line" && id) return ends("c3:line", id);
    return at("c3:part", { folder: rest });
  }
  return null;
}

/**
 * Whether a card ID made with a name from the repository is read back as the family it was made for. "c3:a~owner", of a folder
 * called "a~owner", is not: it would be the owner of the folder "a". Such a thing gets no card, so that one odd name does not
 * take away the questions about everything else.
 */
export const readsBack = (cardId: string, key: FamilyKey): boolean => familyOf(cardId)?.family.key === key;

/** The standing question of a card ID, or null when it is none. */
export function standingOf(cardId: string): StandingQuestion | null {
  const ref = familyOf(cardId);
  return ref?.family.key === "standing" ? standing(cardId.slice(0, 2) as InterviewLevel, ref.parts.key!) : null;
}

/** What a choice of a card means, or null for a choice (or a card) dp does not know. `dont-know` and `rejected` are no choices. */
export function choiceOf(cardId: string, choice: string): ChoiceSpec | null {
  const choices = standingOf(cardId)?.choices ?? familyOf(cardId)?.family.choices ?? [];
  return choices.find((c) => c.key === choice) ?? null;
}

/** dp's own words of a template: "…" stands for each name, with the quotation marks around it. */
const unfilled = (template: string): string => template.replace(/"\{\w+\}"|\{\w+\}/g, "…");

/** Whether a text can be this template, filled. */
function filledFrom(template: string, text: string): boolean {
  const [first, ...rest] = template.split(/\{\w+\}/);
  if (!text.startsWith(first!)) return false;
  if (!rest.length) return text === first;
  let at = first!.length;
  for (const piece of rest.slice(0, -1)) {
    const i = text.indexOf(piece, at);
    if (i < 0) return false;
    at = i + piece.length;
  }
  const last = rest.at(-1)!;
  return text.length - last.length >= at && text.endsWith(last);
}

/**
 * What a card asked and what an answer to it means, in dp's own words: names of the repository are left out ("…"). An empty text says
 * nothing that the ID or the answer's key does not say already.
 */
export function unfilledWords(card: Pick<InterviewCard, "id" | "question" | "choices">, choice: string): { question: string; answer: string } {
  const spec = choiceOf(card.id, choice);
  const standing = standingOf(card.id);
  const ref = familyOf(card.id);
  const label = card.choices.find((c) => c.key === choice)?.label ?? "";
  const labelIn = (w: Wording): string => w.labels?.[choice] ?? spec?.label ?? "";
  // The card does not say which of its family's wordings it has: it is the one that its texts can come from, the longest where two can.
  const asked =
    standing || !ref
      ? []
      : Object.values(ref.family.variants)
          .filter((w) => filledFrom(w.question, card.question))
          .sort((a, b) => unfilled(b.question).length - unfilled(a.question).length);
  const wording = asked.find((w) => filledFrom(labelIn(w), label)) ?? asked[0];
  const answer = unfilled(wording ? labelIn(wording) : (spec?.label ?? ""));
  return {
    question: unfilled(standing ? standing.question : (wording?.question ?? "")),
    answer: answer.toLowerCase() === choice ? "" : answer,
  };
}

/** What a file is built with, as the scan would say. Nothing for a folder: that one is asked about. */
export function languagesOf(path: string): string[] {
  const language = languageOf(path);
  return language === null ? [] : [languageName(language)];
}

/** A thing a person typed in a row: a part like any other from the answer on. */
export interface TypedThing {
  /** `rowKey`. */
  key: string;
  row: Readonly<Record<string, string>>;
  type: ImportObjectType;
  external: boolean;
  name: string;
  description: string;
  technologies: string[];
  archType: string;
  codePaths: string[];
  /** An earlier row gives this name to a thing of another kind. One name is one thing, so this row makes none: the build says so. */
  clash?: true;
}

/** The things an answer names in its rows, and in the one name of a question that asks for one. The plan offers them, and the build makes them. */
export function typedThings(card: string, a: Pick<InterviewAnswer, "choice" | "values">): TypedThing[] {
  const choice = choiceOf(card, a.choice);
  const { family: of } = familyOf(card) ?? {};
  if (!of || !choice?.writes.includes("object")) return [];
  const b = standingOf(card)?.becomes;
  const kinds = new Map((choice.fields ?? []).flatMap((f) => (f.kind === "rows" ? f.columns.flatMap((c) => (c.key === "kind" ? (c.options ?? []) : [])) : [])).map((o) => [o.id, o.label]));
  const things = (type: ImportObjectType, more: (cell: (key: string) => string) => Partial<TypedThing> = () => ({})): TypedThing[] =>
    rowsOf(a.values).flatMap((row) => {
      const cell = (key: string): string => (row[key] ?? "").trim();
      const name = cell("name");
      const path = cell("path");
      const one = {
        key: rowKey(card, name),
        row,
        type,
        external: false,
        name,
        description: cell("about"),
        technologies: cell("technology") ? splitTech(cell("technology")) : languagesOf(path),
        archType: "",
        codePaths: path ? [path] : [],
      };
      return name ? [{ ...one, ...more(cell) }] : [];
    });
  if (of.key === "c1:callers") return things("system", () => ({ external: true }));
  if (of.key === "c2:root" && a.choice === "several") return things("container");
  if (of.key === "c3:layers" && a.choice === "feature") return things("component", (cell) => ({ codePaths: splitTech(cell("paths")).map(trimEndSlashes) }));
  if (b?.kind === "layer") {
    const folders = [...((a.values?.folders as InterviewTicks | undefined)?.yes ?? [])].sort();
    return things("component", () => ({ codePaths: folders.flatMap((x) => familyOf(x.replace(/^card:/, ""))?.parts.folder ?? []) }));
  }
  if (b?.kind !== "objects") return [];
  const named = new Map<string, ImportObjectType>();
  return things(b.type, (cell) => {
    const system = cell("kind") === "system";
    return {
      type: system ? "system" : b.type,
      external: system || b.external === true,
      description: cell("about") || (b.about && !system ? fill(b.about, { kind: kinds.get(cell("kind")) ?? "" }) : ""),
      archType: b.archType ?? (system ? "" : cell("kind")),
    };
  }).map((t) => {
    if (!named.has(t.key)) named.set(t.key, t.type);
    return named.get(t.key) === t.type ? t : { ...t, clash: true };
  });
}

/** The answer writes to a draft, so the fingerprint is held against it and a build can use it. */
export const writesDraft = (cardId: string, choice: string): boolean => (choiceOf(cardId, choice)?.writes ?? []).some((w) => w === "object" || w === "line" || w === "value");

/**
 * The fields of an answer, as they have to be filled: the card's own, then the choice's. A choice that writes nothing ("No line",
 * "Leave them out") needs none of the card's own: nobody has to say what passes along a line that is not there.
 */
export function fieldsAsked<O extends InterviewOptions>(card: Pick<InterviewCard<O>, "id" | "fields">, choice: InterviewChoice<O>): InterviewField<O>[] {
  const nothing = choiceOf(card.id, choice.key)?.writes.length === 0;
  return [...(nothing ? card.fields.map(({ required: _required, ...f }) => f as InterviewField<O>) : card.fields), ...(choice.fields ?? [])];
}

/** Why no line can be drawn between the two ends of a row, or null. `options`: what its two lists offer. `shown`: how a name is written. */
export function endsProblem(options: readonly InterviewOption[], row: Readonly<Record<string, string>>, shown = (name: string): string => name): string | null {
  const [from, to] = [row.from, row.to].map((id) => options.find((o) => o.id === id));
  if (!from || !to) return null;
  const names = { a: shown(from.label), b: shown(to.label) };
  if (from.id === to.id) return fill(TEXTS.sameEnds, names);
  return from.group === OUTSIDE_GROUP && to.group === OUTSIDE_GROUP ? fill(TEXTS.bothOutside, names) : null;
}

/** "I don't know" puts the question on the checklist. */
export const onChecklist = (cardId: string): boolean => familyOf(cardId)?.family.checklist ?? false;

/** A template with its `{x}` filled. A value that is missing is a mistake of the caller, so it throws. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = Object.hasOwn(values, key) ? values[key] : undefined;
    if (v === undefined) throw new Error(`"${key}" is missing for: ${template}`);
    return String(v);
  });
}
