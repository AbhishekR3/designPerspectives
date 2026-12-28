/**
 * Every rule dp checks (MOD-20, Wave 8): what it is called, what it means, how serious and how sure it is, its limits, the
 * reference note about it, and the preset that switches it on. One table, read by the checks (src/core/rules/, src/core/findings.ts,
 * src/core/findingChecks.ts), `dp check`, the Rules page and the Findings page.
 *
 * Which rules run is in the sidecar (`rules`, src/core/rules/settings.ts): the presets that are on, and what a team changed of
 * single rules. `ruleState` is the one reading of it. A rule never stops a save: it makes findings (MOD-19).
 *
 * The rule IDs, the preset IDs and the names of the limits are in people's files, and so are the key facts of a rule's findings
 * (through the IDs in `dp.acks`): never change one. A key fact is never the text of a finding, a count, a list or the ID of
 * another object of the model.
 *
 * Pure: no Node and no DOM imports.
 */

import { MANY_DRIVING } from "./characteristics.js";
import { KEY_CODE_RULES, type FindingClass, type FindingSeverity } from "./types.js";

export type RuleCategory = "c4" | "structure" | "data" | "security" | "runtime" | "code" | "contracts" | "records" | "checklist";

export const RULE_CATEGORY_LABEL: Readonly<Record<RuleCategory, string>> = {
  c4: "C4 basics",
  structure: "Structure",
  data: "Data",
  security: "Security",
  runtime: "At run time",
  code: "Code",
  contracts: "Contracts",
  records: "Decisions and files",
  checklist: "From the checklist",
};

/** A limit or a choice of a rule. A stored value that does not fit counts as not set. */
export type RuleParam =
  | { id: string; kind: "number"; label: string; hint: string; default: number; min: number; max: number }
  /** The name of a tag group; "" when none is chosen. Follows a rename of the group. */
  | { id: string; kind: "tagGroup"; label: string; hint: string; default: string }
  /** Words, each one line; case is ignored when they are compared. */
  | { id: string; kind: "list"; label: string; hint: string; default: readonly string[] };
export type RuleParamValue = number | string | string[];

export interface RuleDef {
  /** A few words, for a heading. */
  title: string;
  category: RuleCategory;
  severity: FindingSeverity;
  class: FindingClass;
  /** What a finding of this rule means, in one sentence. */
  means: string;
  /** Why it matters and what to do about it. */
  explain: string;
  params?: readonly RuleParam[];
  /** The slug of the reference note about it (REC-06, src/core/referenceStarters.ts). */
  reference?: string;
  /** An empty field, not something wrong: left out of the number on the Findings button, the bell and the home page (MOD-16). */
  gap?: true;
  /** Always on, and its severity cannot be changed: why. */
  fixed?: string;
  /** On and off with this rule: it has no switch of its own. */
  follows?: string;
  /** A check of the checklist only, never a finding: why. */
  checklistOnly?: string;
}

const MODEL_ERROR = "The model is broken until this is fixed, so it is always checked.";

/** Every rule, with the target and the key facts of its findings in the comment. "(none)": one finding per target. */
export const RULES = {
  // ---- empty fields per C4 level (MOD-16). The first three are also checks of the checklist.
  // Target: the element. Key facts: (none).
  descriptions: {
    title: "Everything has a description",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A person, system, container or component has no description.",
    explain: 'A name alone leaves a reader guessing what a box does. One sentence is enough; "TBD" counts as filled in.',
    gap: true,
  },
  technology: {
    title: "Containers and components name their technology",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A container or component has no technology.",
    explain: 'What it is built with decides who can work on it and how it runs. "TBD" counts as filled in.',
    gap: true,
  },
  // Target: the relationship. Key facts: (none).
  labels: {
    title: "Every line says what flows",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: 'A line has no label, or only the "Uses" that dp fills in.',
    explain: 'Say what one does with the other: "Sends payment requests to", "Reads statements from".',
    gap: true,
  },
  "c4/line-technology": {
    title: "Lines between containers name their technology",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A line between two containers, or between parts of two containers, has no technology.",
    explain: "The protocol (HTTPS, SQL, Kafka) says how two parts talk and what happens when one is down. A line inside one container needs none, nor does a line of a person or a whole system.",
    gap: true,
  },
  // Target: the element. Key facts: (none).
  "c4/unconnected": {
    title: "Every box has a line",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A person, system, container or component has no line to or from anything outside it.",
    explain:
      "A reader cannot tell what a box on its own has to do with the rest. Draw the line that is missing, take the box out, or acknowledge the finding when the box is on its own on purpose. A line of something inside the box counts, and so does a step of a pipeline that the box or something inside it does; a line between two parts of the box does not. Not checked while the model has no line at all, in the shared catalog of a hub, or for a person whose role does not show everything.",
  },
  // Target: the flow. Key facts: (none).
  "c4/mixed-levels": {
    title: "A flow stays on one level",
    category: "c4",
    severity: "warning",
    class: "computed",
    means: "A flow shows a box and something inside that box side by side.",
    explain: "A reader cannot tell whether the step means the whole box or the part of it. Take the steps from the level the flow is about.",
  },

  // ---- code paths of an element or a relationship. Key fact: the path as stored.
  "code/path-hidden": {
    title: "Code paths dp can read",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path is hidden (a name starting with a dot) and dp does not read it, so it maps nothing.",
    explain: "Take the path out, or map a path that is not hidden.",
  },
  "code/path-own-folder": {
    title: "Code paths outside the project's own folders",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path lies in the project's own folders, where dp never reads code, so it maps nothing.",
    explain: "Take the path out, or map the folder the code is in.",
  },
  "code/path-missing": {
    title: "Code paths that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A code path does not exist in the code folder.",
    explain: "The code was moved or deleted, or the path has a typing slip. Correct it, or take it out.",
  },
  // Target: the container. Key facts: (none).
  "code/unmapped": {
    title: "Every source file belongs to a component",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "Source files under a container's code paths belong to no component.",
    explain: "The components do not tell the whole story of the container. Map the files to a component, or add one. Needs a scan of the code.",
  },

  // ---- key code of an element. Key facts: the entry's path, and its name ("" when it has none).
  [KEY_CODE_RULES.fileMissing]: {
    title: "Key code files that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code file is not in the code any more.",
    explain: "Pin the file that took its place, or take this one out.",
  },
  [KEY_CODE_RULES.nameMissing]: {
    title: "Key code names that exist",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code name is not in its file any more; the file is still there.",
    explain: "Pin where the name went, or take it out.",
  },
  [KEY_CODE_RULES.outsidePaths]: {
    title: "Key code inside the code paths",
    category: "code",
    severity: "warning",
    class: "computed",
    means: "A key code file is not under the element's code paths any more.",
    explain: "Add its folder to the code paths, or take the pin out.",
  },

  // ---- decisions. Target: the project. First key fact: the decision's file name without its number (applying a draft can renumber it),
  // or with it where two decisions have the same name.
  // Second: the ID in "About", as written. Nothing in the model has that ID, so nothing can rename it.
  "decision/about-gone": {
    title: "Decisions about things that exist",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision is about an object that is no longer in the model.",
    explain: "Name what took its place, or take it out of the decision.",
  },
  // Second, for both: the path of the link as written.
  "decision/link-missing": {
    title: "Decision links that open",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision links to a code file that does not exist in the code folder.",
    explain: "Correct the link, or take it out.",
  },
  "decision/link-own-folder": {
    title: "Decision links outside the project's own folders",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision links to a file in the project's own folders, which dp does not open as code.",
    explain: "Link to the code, or attach the file.",
  },
  // Second: the ID of the checklist item, as written.
  "decision/assumption-gone": {
    title: "Decisions rest on assumptions that are written down",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision cites an assumption that is not in the checklist.",
    explain: "Cite the item that took its place, or take it out of the decision.",
  },

  // Second: the name as written under `impacts:`, or the item (or the whole value) as written when it cannot be read.
  "decision/impact-unknown": {
    title: "Expected impacts name characteristics that exist",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A decision expects a change that dp cannot put beside a characteristic.",
    explain: "Name a characteristic of the list and the stars, like Scalability:+1, or take the item out of the decision.",
  },

  // ---- data access. Target: the element that holds the data. Key fact: the name of the data.
  "data/sensitive-delete": {
    title: "People who can delete sensitive data",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "People can delete sensitive data, on their own line or through what they can reach.",
    explain: "If they should, acknowledge it and say why. If not, change the letters on the lines.",
  },
  "data/nobody-creates": {
    title: "Data that something creates",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "Lines read, update or delete data that no line creates.",
    explain: "Add the letter C to the line that creates it, or a line for what fills it.",
  },
  // Target: the relationship. Key fact: the name of the data.
  "data/not-listed": {
    title: "Lines name data that is listed",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "A line names data that neither of its ends lists.",
    explain: "Add it to the data of the element that holds it, or take it off the line.",
  },
  // Target: the project. Key facts: (none).
  "data/check-skipped": {
    title: "The check for deletes could run",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "The model is too large for the check of who can delete sensitive data, so nothing was checked.",
    explain: "A check that did not run must not look like a clean one. The Data access page still shows every letter.",
    follows: "data/sensitive-delete",
  },
  // Target: the element that holds the data. Key fact: the name of the data.
  "data/several-writers": {
    title: "One container writes each piece of data",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "Several containers create, change or delete the same data in a store.",
    explain:
      "No single place then keeps the rules about it, and two changes at once can undo each other. Let one container own it and the others ask that one. Counted for data in a database, a cache, a file store or a document, by its symbol. A service owns the data it holds, and events do not change each other, so neither counts. What has no symbol, or Cloud service, is listed as not checked.",
    params: [
      {
        id: "from",
        kind: "number",
        label: "Containers that write it, from",
        hint: "How many containers have the letter C, U or D on it. A system drawn without containers counts as one.",
        default: 2,
        min: 2,
        max: 1000,
      },
    ],
    reference: "distributed-monolith",
  },
  // Target: the database. Key facts: (none).
  "data/shared-database": {
    title: "A database belongs to one container",
    category: "data",
    severity: "warning",
    class: "computed",
    means: "Several containers write to one database, or have a line to it that does not say whether they do.",
    explain:
      "A change of a table then has to be made in all of them at once. Give the data to one container and let the others ask it, or give each its own schema. A container with only the letter R on its lines is not counted. A box counts as a database by its symbol.",
    params: [{ id: "from", kind: "number", label: "Containers, from", hint: "How many containers write to it, or do not say. A starting value, not a measured one.", default: 2, min: 2, max: 1000 }],
    reference: "distributed-monolith",
  },
  // Target: the element that holds the data. Key fact: the name of the data.
  "data/sensitive-readers": {
    title: "Who can read sensitive data",
    category: "data",
    severity: "info",
    class: "computed",
    means: "People can read sensitive data, on their own line or through what they can reach.",
    explain: "Go through the list and ask of each whether they need it. The Data access page shows the way each one takes. As there, a way of more than six lines is not followed.",
  },

  // ---- contracts (Wave 13): the file that says what a service sends or takes, and what somebody marked as checked.
  // Target: the relationship of the consumer. Key facts: the contract's kind, file, pointer (always of one operation) and direction, each
  // "" when it has none; then "" for a contract with a file, else whose example data it is: "own" (this relationship's) or "other"; then
  // the fingerprint of the contract as it is now, or "gone" for an operation that is not in the file any more.
  "contract/breaking": {
    title: "Contracts that did not break since they were checked",
    category: "contracts",
    severity: "warning",
    class: "computed",
    means: "What a service sends or takes changed since somebody checked it, in a way that can break the one who uses it.",
    explain:
      'A field is gone, its type changed so that it can break somebody, something new is required, or the operation is not there any more. Look at the code of the one who uses it, change it where it needs to, then press "Mark as checked". dp compares the fields that were there when it was checked: it does not know which of them the code uses.',
  },
  "contract/changed": {
    title: "Contracts that are as they were when checked",
    category: "contracts",
    severity: "warning",
    class: "computed",
    means: "What a service sends or takes changed since somebody checked it, and dp cannot tell whether that breaks the one who uses it.",
    explain:
      'A new field, a wider type for what is sent or a narrower one for what comes back, a limit, a list of allowed values: some of it is harmless and some is not, and dp does not guess. Look at the change, then press "Mark as checked".',
  },
  // Target: the relationship that has the contract. Key facts: the kind, file, pointer and direction as the contract has them, then the part
  // that cannot be used: "" for all of it, a pointer, the endpoint that names nothing in the file, or "endpoints" when the relationship names none.
  "contract/unreadable": {
    title: "Contracts dp can read",
    category: "contracts",
    severity: "warning",
    class: "computed",
    means: "A contract names a file, or something in a file, that dp cannot use.",
    explain:
      "The file is not there, is no JSON or is too large, or it does not have what the contract or an endpoint names. Or it is an OpenAPI file, and the relationship names no endpoints. dp reads JSON only, so export a contract in YAML to JSON. Until then dp cannot say when it changes.",
  },
  // As contract/breaking, without the fingerprint.
  "contract/unchecked": {
    title: "Contracts somebody has checked",
    category: "contracts",
    severity: "info",
    class: "computed",
    means: "Nobody marked a contract as checked for one who uses it, so dp cannot say when it changes for them.",
    explain: 'Look once at what the service sends or takes and at the code that uses it, then press "Mark as checked". From then on dp says when it changes.',
  },
  // Target: the relationship. Key facts: (none).
  "contract/live-shape": {
    title: "Live calls look like the example data",
    category: "contracts",
    severity: "info",
    class: "computed",
    means: "The last call that System Testing saw on a relationship does not have the fields of its example data.",
    explain: "Only the names and types at the top level are compared, never a value, and one of the request and the answer is enough. Correct the example data, or find out why the call is different.",
  },

  // ---- samples. Target: the relationship or the flow. Key facts: "sample" for a relationship's own; "stage" and the stage's ID;
  // "step" and the sha1 of the sample for a flow step (a step's number changes when another step goes).
  "sample/too-long": {
    title: "Samples of a sensible length",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A stored sample is longer than dp takes.",
    explain: "An older dp or a hand edit stored it. Nothing was cut: shorten it.",
  },

  // ---- attachments. Target: the project. Key fact: the file's hash.
  "attachment/unused": {
    title: "Stored files that are used",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "A stored file is not used by anything.",
    explain: "It makes the repository heavier for nothing. Someone with the permission edit can remove it.",
  },
  "attachment/missing": {
    title: "Attached files that are stored",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "Something refers to an attached file that is not in the store.",
    explain: "It was not pulled yet, or was removed by hand. Attach it again, or take it off.",
  },
  // Key facts: (none).
  "attachment/store-near-cap": {
    title: "Room for attached files",
    category: "records",
    severity: "warning",
    class: "computed",
    means: "The stored files take most of what a project may hold.",
    explain: "They are kept in the git repository, which makes it heavy to clone and pull. Remove what is no longer needed.",
  },

  // ---- broken connections. The errors are also problems of `dp check` (validate.ts) and cannot be acknowledged.
  // Target: the relationship. Key fact: "source" or "destination".
  "connection/missing-end": {
    title: "Lines with two ends",
    category: "structure",
    severity: "error",
    class: "computed",
    means: "A relationship starts or ends at an element that is not in the model.",
    explain: "Delete the relationship, or give it an end that exists.",
    fixed: MODEL_ERROR,
  },
  // Target: the diagram or flow. Key fact: the relationship's ID as written. Nothing in the model has that ID.
  "connection/missing-step": {
    title: "Flow steps over lines that exist",
    category: "structure",
    severity: "error",
    class: "computed",
    means: "A flow or a diagram names a relationship that is not in the model.",
    explain: "Take the step out, or draw the line it needs.",
    fixed: MODEL_ERROR,
  },
  // Target: the relationship. Key fact: the stage's ID (its name when a hand-edited stage has no ID).
  "connection/stage-element": {
    title: "Stages that lead somewhere",
    category: "structure",
    severity: "info",
    class: "computed",
    means: "A stage of a relationship names an element that is not in the model, so the stage leads nowhere.",
    explain: "Choose the element that does this step, or none.",
  },

  // ---- structure. Target: the container or software system. Key facts: (none), so an acknowledgement stays while who depends on it changes.
  "structure/bottleneck": {
    title: "Bottleneck candidates",
    category: "structure",
    severity: "info",
    class: "heuristic",
    means: "Many containers or software systems have a line to one container or software system: a suggested risk, not a proven bug.",
    explain: "When it is slow or down, all of them may be. Look at how many copies run, and whether a queue or a cache stands in between.",
    params: [{ id: "dependents", kind: "number", label: "Others with a line to it, from", hint: "How many other containers and software systems have a line to it.", default: 4, min: 2, max: 1000 }],
  },

  // ---- structure, the preset's own (Wave 8). Every limit counts from its number on.
  // Target: the loop's first member in the model's order. Key fact: the level where it closes ("component", "container", "system").
  "structure/cycle": {
    title: "No loops of dependencies",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "Components, containers or systems depend on each other in a loop: the lines out of each one lead back to it.",
    explain:
      "None of them can be changed, tested or released without the others. Break the loop at the line that only tells the other something: send an event there, or move what both need into a third box. A line of a part counts for what it is inside of. A loop is told once, where it closes in most detail: between components, else between containers, else between systems. People are in none.",
    reference: "big-ball-of-mud",
  },
  // Target: the relationship. Key facts: (none).
  "structure/layers": {
    title: "Lines follow the layers",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "A line goes from a lower layer up to a higher one.",
    explain:
      "Layers keep a change of the screen out of the data and the other way round, as long as only the upper one knows the lower one. Turn the line around, or send an event. The layers are the values of a tag group, the top layer first; a box with no value takes the one of what it is inside of.",
    params: [{ id: "group", kind: "tagGroup", label: "Tag group of the layers", hint: "Its values in order, the top layer first. None: the rule is not checked.", default: "" }],
  },
  // Target: the element, a software system, container or component. Key facts: (none), for both.
  "structure/many-dependents": {
    title: "Not too many depend on one box",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "Many other boxes have a line to this one (Ca on the Metrics page).",
    explain:
      "A change here can break every one of them, so it has to be stable and well tested. This is the Ca of the Metrics page, counted on the diagram where the box is one of the parts, people included. The bottleneck candidates count something else: only containers and systems, wherever they are.",
    params: [{ id: "from", kind: "number", label: "Boxes that depend on it, from", hint: "How many other boxes have a line to it.", default: 10, min: 2, max: 1000 }],
  },
  "structure/many-dependencies": {
    title: "One box does not depend on too many",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "This box has a line to many others (Ce on the Metrics page).",
    explain: "A change or an outage of any of them can reach it. See whether it does too much: split it, or let one box stand between. This is the Ce of the Metrics page.",
    params: [{ id: "from", kind: "number", label: "Boxes it depends on, from", hint: "How many other boxes it has a line to.", default: 10, min: 2, max: 1000 }],
  },
  "structure/god-component": {
    title: "No box in the middle of everything",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "Many boxes depend on this one, and it depends on many itself.",
    explain: "It is hard to change, because many need it, and it has to change often, because it needs many. Such a box (a god component) mostly does several jobs: give each job a box of its own.",
    params: [
      { id: "dependents", kind: "number", label: "Boxes that depend on it, from", hint: "How many other boxes have a line to it (Ca).", default: 5, min: 2, max: 1000 },
      { id: "dependencies", kind: "number", label: "and boxes it depends on, from", hint: "How many other boxes it has a line to (Ce).", default: 5, min: 2, max: 1000 },
    ],
    reference: "accidental-soa",
  },
  // Target: the relationship. Key facts: (none).
  "structure/frontend-database": {
    title: "Front ends go through an API",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "A web or mobile front end, or a part of one, has a line to a database.",
    explain:
      "What runs with the user cannot keep a password or a rule: anybody can read the first and skip the second. Put a service between, which checks who asks and what they may see. A box counts by its symbol: Web UI or Mobile app, and Database. What a front end stores within itself does not count.",
  },
  // Target: the element, a container or component. Key facts: (none).
  "structure/entity-trap": {
    title: "Names that say what a box does",
    category: "structure",
    severity: "info",
    class: "heuristic",
    means: "A name ends in a word that says little, such as Manager or Handler: a hint that the box collects all that touches one kind of record.",
    explain: "Say what it does (“Accepts orders”), and see whether it is one job. A framework may ask for such a name: take that word off the list.",
    params: [
      {
        id: "words",
        kind: "list",
        label: "Endings",
        hint: "The last word of a name: “Order Manager” and “OrderManager” both count, “Coprocessor” does not end in Processor.",
        default: ["Manager", "Supervisor", "Controller", "Handler", "Engine", "Processor"],
      },
    ],
    reference: "entity-trap",
  },
  // Target: the container. Key facts: (none).
  "structure/no-decision": {
    title: "Containers have a decision behind them",
    category: "structure",
    severity: "info",
    class: "heuristic",
    means: "No proposed or accepted decision is about this container, about a part of it, or about a line at one of them.",
    explain:
      "Somebody decided that it runs on its own, and with which technology. While nobody wrote it down, the next person can only guess why. The containers of external systems are left out, and nothing is found while the model has no decision at all.",
  },
  // Target: the software system. Key facts: (none).
  "structure/too-many-services": {
    title: "Not too many services in one system",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "A software system has many containers that are services.",
    explain:
      "Each one is deployed, watched and secured on its own, and that work grows with every service. See which ones always change together, and make one of them. A container counts by its symbol, Service / application.",
    params: [{ id: "from", kind: "number", label: "Services, from", hint: "How many services one system has. A starting value, not a measured one.", default: 20, min: 2, max: 1000 }],
    reference: "grains-of-sand",
  },
  // Target: the element. Key facts: (none).
  "structure/many-driving": {
    title: "Not everything about a part is driving",
    category: "structure",
    severity: "warning",
    class: "computed",
    means: "A part has many driving characteristics.",
    explain:
      "When everything is the most important, nothing is, and each one a design must be good at costs something. The usual advice is about seven at most: keep those that would change the design.",
    params: [
      {
        id: "from",
        kind: "number",
        label: "Driving characteristics, from",
        hint: "How many driving characteristics one part has. A starting value, not a measured one.",
        default: MANY_DRIVING,
        min: 2,
        max: 100,
      },
    ],
  },

  // ---- at run time (Wave 8).
  // Target: the first of the lines between the two, in the model's order. Key facts: (none).
  "runtime/chatty-pair": {
    title: "Two containers do not talk all the time",
    category: "runtime",
    severity: "warning",
    class: "computed",
    means: "Many lines go between the same two containers, or between their parts.",
    explain: "Each line is a call over the network that can be slow or fail. Two containers with that much to say may be one, or need one larger call instead of many small ones.",
    params: [
      {
        id: "from",
        kind: "number",
        label: "Lines, from",
        hint: "How many lines go between the two, in both directions together. A system drawn without containers counts as one.",
        default: 5,
        min: 2,
        max: 1000,
      },
    ],
    reference: "grains-of-sand",
  },
  // Target: the flow. Key facts: (none).
  "runtime/long-chain": {
    title: "No long chains of waiting calls",
    category: "runtime",
    severity: "warning",
    class: "approximate",
    means: "In a flow, one container waits for a second, which waits for a third, and so on.",
    explain:
      "The first one is as slow as all of them together, and down when any of them is. Answer first and do the rest later, or send an event. A call counts as waited for by the kind of its line, or by the technology when no kind is set (HTTPS, gRPC, SQL). A step at a whole system whose containers are in the model is not counted: draw it at the container.",
    params: [
      {
        id: "from",
        kind: "number",
        label: "Calls in a row, from",
        hint: "How many calls between containers wait for each other. A system drawn without containers counts as one.",
        default: 4,
        min: 2,
        max: 100,
      },
    ],
    reference: "distributed-monolith",
  },
  // Target: the element that holds the loop's first topic, in the model's order. Key fact: the name of that topic.
  "runtime/event-loop": {
    title: "Events do not go round in a loop",
    category: "runtime",
    severity: "warning",
    class: "computed",
    means: "Events that a container writes to a topic lead, over what reads them, back to what it reads: over other containers, or at once when it reads the topic it writes.",
    explain:
      "One event can then start itself again and never stop. Make sure that something ends it, for example a check whether the event was seen before, and acknowledge this with that reason. Read from the data letters on the lines to a queue: R reads, C and U write.",
    reference: "choreography-vs-orchestration",
  },
  // Target: the element that holds the topic. Key fact: the name of the topic.
  "runtime/unread-topic": {
    title: "Every topic has a reader",
    category: "runtime",
    severity: "warning",
    class: "computed",
    means: "Something writes to a topic and nothing in the model reads it.",
    explain:
      "Either a reader is missing in the model, or the events are sent for nobody. Draw the reader, or stop sending them. Nothing is said of a queue that is external or shared through the catalog: its readers may be outside this model.",
    reference: "swarm-of-gnats",
  },

  // ---- security of the architecture (Wave 8): what the model says, not a scan of what runs.
  // Target: the container, or a software system drawn without containers. Key facts: (none).
  "security/external-facing": {
    title: "Containers that face the outside",
    category: "security",
    severity: "info",
    class: "computed",
    means: "A person or a software system from outside has a line to this container, or to this system when its containers are not drawn.",
    explain: "This is where an attack starts, so this is where the checks belong: who asks, what they may do, and how often. A person or system is from outside when it is marked external.",
  },
  // Target: the relationship or the element. Key fact: the name of the sensitive data.
  "security/unencrypted-sensitive": {
    title: "Sensitive data is encrypted",
    category: "security",
    severity: "warning",
    class: "approximate",
    means: "Sensitive data goes over a technology that does not encrypt, or is on something tagged as unencrypted.",
    explain:
      "Anybody on the way can read it. Use the encrypted one (HTTPS, SFTP), or say why it is safe here. The technology is read by its name: “HTTP” and “HTTP or HTTPS” count, “HTTPS” and “HTTP over TLS” do not.",
    params: [
      { id: "technologies", kind: "list", label: "Technologies that do not encrypt", hint: "Compared word by word, so HTTP is not HTTPS.", default: ["HTTP", "FTP", "Telnet"] },
      { id: "tags", kind: "list", label: "Tags that say so", hint: "A tag of an element or a line, or the value of a tag group.", default: ["Unencrypted"] },
    ],
  },

  // ---- the other checks of the checklist (REC-05): off as findings until a team switches one on. Target: the element for
  // "containers" and "code-paths", else the project. Key facts: (none).
  people: {
    title: "The model has people",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "There is no person in the model yet.",
    explain: "Who uses the system is the start of its context.",
  },
  containers: {
    title: "Your systems have containers",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "A system of your own has no containers, or there is no system of your own yet.",
    explain: "Open the system and add what it is made of: the parts that run on their own.",
  },
  "code-paths": {
    title: "Containers and components are mapped to code",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "A container or component of your own has no code path.",
    explain: "With a code path, a box opens its code, and dp can say when that code is gone.",
  },
  decisions: {
    title: "There is a decision record",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The model has no decision record yet.",
    explain: "Write down why, not only what: the choice, the options and the reason.",
  },
  flows: {
    title: "There is a flow",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The model has no flow yet.",
    explain: "One flow, step by step, shows how the boxes work together.",
  },
  "model-errors": {
    title: "The model has no problem",
    category: "checklist",
    severity: "error",
    class: "computed",
    means: "The model breaks one of dp's rules for a model.",
    explain: "The first problem is named on the checklist, all of them on the Findings page and in dp check.",
    checklistOnly: "dp check always reports the problems of the model.",
  },
  intake: {
    title: "The form about the system is answered",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The form “About this system” of the code import has questions without an answer.",
    explain: "The code cannot say who uses the system or what it must hold up to. Answer them on the Import code page.",
  },
  scan: {
    title: "The code was scanned",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The code has not been scanned yet.",
    explain: "Scan it on the Import code page, or with dp scan.",
  },
  "level-c1": {
    title: "The system context is final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The system context (C1) of the code import is not marked final.",
    explain: "Mark it final on the Import code page once the people and systems are right.",
  },
  "level-c2": {
    title: "The containers are final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The containers (C2) of the code import are not marked final.",
    explain: "Mark them final on the Import code page once they are right.",
  },
  "level-c3": {
    title: "The components are final",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "The components (C3) of the code import are not marked final.",
    explain: "Mark them final on the Import code page once they are right.",
  },
  review: {
    title: "Imported items are reviewed",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "Items that nothing confirms wait in an import draft.",
    explain: "Look at each in Review import: keep it, correct it or reject it.",
  },
  unmapped: {
    title: "No source file is left out",
    category: "checklist",
    severity: "warning",
    class: "computed",
    means: "Source files under a container's code paths belong to no component.",
    explain: "Map the files to a component, or add one.",
    checklistOnly: "As a finding this is the rule “Every source file belongs to a component”.",
  },
} as const satisfies Record<string, RuleDef>;

export type RuleId = keyof typeof RULES;
export const RULE_IDS = Object.keys(RULES) as RuleId[];
export const isRuleId = (id: string): id is RuleId => Object.hasOwn(RULES, id);
export const ruleDef = (id: RuleId): RuleDef => RULES[id];
/** A rule in words: its title, or the ID as it is for a rule this dp does not know (a newer dp's, or a typing slip). */
export const ruleTitle = (rule: string): string => (isRuleId(rule) ? ruleDef(rule).title : rule);

/** An empty field (MOD-16): a warning that the number on the Findings button, the bell and the home page leaves out. */
export const isGap = (rule: string): boolean => isRuleId(rule) && ruleDef(rule).gap === true;

/**
 * Whether an open finding is in the one number of the Findings button, the bell and the home page: a warning, unless it is about an
 * empty field (MOD-16), and a problem a team made of a rule. An error of the model itself is not: it is one of the problems of
 * the model, and those are shown as that.
 */
export const inTheNumber = (f: { rule: string; severity: FindingSeverity }): boolean =>
  f.severity === "warning" ? !isGap(f.rule) : f.severity === "error" && isRuleId(f.rule) && !ruleDef(f.rule).fixed;

// ------------------------------------------------------------------ the presets

export interface Preset {
  title: string;
  /** What switching it on is good for, in one sentence. */
  description: string;
  /** On in a project that never changed its rules. */
  onByDefault?: true;
  rules: readonly RuleId[];
}

/** In the order the Rules page shows them. A rule in no preset (and not from the checklist) is one of dp's own: on until switched off. */
export const PRESETS = {
  "c4-basics": {
    title: "C4 basics",
    description: "Every box says what it is and has a line, every line says what flows, and a flow stays on one level.",
    onByDefault: true,
    rules: ["descriptions", "technology", "labels", "c4/line-technology", "c4/unconnected", "c4/mixed-levels"],
  },
  structure: {
    title: "Structure",
    description: "No loops, no box in the middle of everything, lines that follow the layers, and front ends that go through an API.",
    rules: [
      "structure/cycle",
      "structure/layers",
      "structure/many-dependents",
      "structure/many-dependencies",
      "structure/god-component",
      "structure/frontend-database",
      "structure/entity-trap",
      "structure/no-decision",
    ],
  },
  data: {
    title: "Data",
    description: "One owner for each piece of data and each database, and a list of who can read what is sensitive.",
    rules: ["data/several-writers", "data/shared-database", "data/sensitive-readers"],
  },
  microservices: {
    title: "Microservices",
    description: "Services that stand on their own: no shared database, no chatter, no long chains of calls, and not too many of them.",
    rules: ["data/shared-database", "runtime/chatty-pair", "runtime/long-chain", "structure/too-many-services"],
  },
  "event-driven": {
    title: "Event-driven",
    description: "Events that end somewhere: no loops of events, and a reader for every topic.",
    rules: ["runtime/event-loop", "runtime/unread-topic"],
  },
  "security-basics": {
    title: "Security basics",
    description: "Where the outside gets in, and sensitive data that nobody encrypts, as far as the model says it.",
    rules: ["security/external-facing", "security/unencrypted-sensitive"],
  },
} as const satisfies Record<string, Preset>;

export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];
export const isPresetId = (id: string): id is PresetId => Object.hasOwn(PRESETS, id);
export const presetDef = (id: PresetId): Preset => PRESETS[id];
export const presetsOf = (rule: RuleId): PresetId[] => PRESET_IDS.filter((p) => presetDef(p).rules.includes(rule));

// ------------------------------------------------------------------ the settings

/** What a team changed of one rule. `off: false` switches it on although no preset that has it is on. */
export interface RuleOverride {
  off?: boolean;
  severity?: FindingSeverity;
  params?: Record<string, RuleParamValue>;
}

/** The rules as a project has them, read from its sidecar (`readRules` in src/core/rules/settings.ts). */
export interface RulesSettings {
  /** The presets that are on, dp's own order first; a name this version of dp does not know is kept. */
  presets: string[];
  /** By rule ID; a rule this version of dp does not know is kept. */
  overrides: Record<string, RuleOverride>;
}

/** What to change of one rule; what is left out stays, and null takes a part back to the default. */
export type RuleChange = { off?: boolean | null; severity?: FindingSeverity | null; params?: Record<string, RuleParamValue | null> };

/** The body of `PATCH /api/rules-settings`: presets on or off, and rules; null for a rule takes back everything that was changed of it. */
export type RulesChange = { presets?: Record<string, boolean>; overrides?: Record<string, RuleChange | null> };

export const DEFAULT_PRESETS: readonly PresetId[] = PRESET_IDS.filter((p) => presetDef(p).onByDefault);
/** The rules that run because somebody chose a preset: those of the presets that are off in a new project. */
export const CHOSEN_RULES: readonly RuleId[] = RULE_IDS.filter((rule) => presetsOf(rule).some((p) => !DEFAULT_PRESETS.includes(p)));
export const DEFAULT_RULES: RulesSettings = { presets: [...DEFAULT_PRESETS], overrides: {} };

/** Why a rule is on or off: dp's own (`always`), a preset that is on, switched on or off by itself, or nothing switches it on. */
export type RuleWhy = "always" | "preset" | "alone" | "switched-off" | "not-on";

export interface RuleState {
  on: boolean;
  why: RuleWhy;
  severity: FindingSeverity;
  /** Every limit of the rule: the team's value where it fits, else the default. */
  params: Record<string, RuleParamValue>;
  /** The presets that are on and have it. */
  presets: PresetId[];
}

/** Most entries of a limit that is a list of words, and the most characters of one. */
export const RULE_WORDS_MAX = 50;
export const RULE_WORD_MAX = 60;

/** A limit's value as it counts: the stored one when it fits, else undefined. */
export function fittingParam(p: RuleParam, v: unknown): RuleParamValue | undefined {
  if (p.kind === "number") return typeof v === "number" && Number.isInteger(v) && v >= p.min && v <= p.max ? v : undefined;
  if (p.kind === "tagGroup") return typeof v === "string" ? v : undefined;
  return Array.isArray(v) && v.length <= RULE_WORDS_MAX && v.every((x) => typeof x === "string" && [...x].length <= RULE_WORD_MAX) ? [...(v as string[])] : undefined;
}

/** Whether a team may choose how serious a rule is: not for a guess, which stays a suggestion (Q8.5), nor for a fixed one. */
export const canChangeSeverity = (rule: RuleId): boolean => ruleDef(rule).class !== "heuristic" && !ruleDef(rule).fixed && !ruleDef(rule).checklistOnly;
export const canSwitch = (rule: RuleId): boolean => !ruleDef(rule).fixed && !ruleDef(rule).follows && !ruleDef(rule).checklistOnly;

/** The one reading of the settings for a rule. */
export function ruleState(settings: RulesSettings, rule: RuleId): RuleState {
  const def = ruleDef(rule);
  const own: RuleOverride = settings.overrides[rule] ?? {};
  const params = Object.fromEntries((def.params ?? []).map((p) => [p.id, fittingParam(p, own.params?.[p.id]) ?? (typeof p.default === "object" ? [...p.default] : p.default)]));
  const severity = (canChangeSeverity(rule) && own.severity) || def.severity;
  const all = presetsOf(rule);
  const presets = all.filter((p) => settings.presets.includes(p));
  const state = (on: boolean, why: RuleWhy): RuleState => ({ on, why, severity, params, presets });
  if (def.checklistOnly) return state(false, "not-on");
  if (def.fixed) return state(true, "always");
  if (def.follows) {
    const led = ruleState(settings, def.follows as RuleId);
    return state(led.on, led.why);
  }
  if (own.off === true) return state(false, "switched-off");
  if (!all.length && def.category !== "checklist") return state(true, "always");
  if (presets.length) return state(true, "preset");
  return own.off === false ? state(true, "alone") : state(false, "not-on");
}
