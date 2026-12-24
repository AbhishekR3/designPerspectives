/**
 * The fixed sentences of the interview that are no question (COD-17): why a card is asked again, why a section waits, why a save
 * or a build is refused. One home, so the page, the routes and the tests say the same. `{x}` is filled by `fill`
 * (interviewFamilies.ts). Plain text, never Markdown.
 */

export const TEXTS = {
  // ---- a card (`InterviewCard.note`)
  inModel: "In the model as “{name}”.",
  /** Where there is no name to give: a line, a value, a webhook a label of the model holds. */
  inModelPlain: "In the model already.",
  rejectedInReview: "You rejected this in the review of a draft. Answer it again to bring it back.",
  notOffered: "This answer is not offered any more. Answer it again.",
  proposalChanged: "dp's proposal changed since you answered. Check it again.",
  optionGone: "“{label}” is not in the list any more.",
  newItems: "{n} new since you answered.",
  /** What an answer put into the model is not there any more. The next draft leaves it alone until it is answered again. */
  goneThing: "“{name}” came into the model from this answer and is not there any more. Answer it again to bring it back.",
  goneLine: "The line from {a} to {b} came into the model from this answer and is not there any more. Answer it again to bring it back.",
  goneValue: "What you answered was changed in the model, at {name}. Answer it again to write it there once more.",
  /** A question about what a linked copy has from the shared catalog, with an answer of before it was one. */
  fromCatalog: "“{name}” is a copy from the shared catalog now. Change there what it is built with.",
  /** A folder went to another part after its files were picked, or it was never one of this part. */
  outsideCode: "{path} is not in the folders of {name}. Answer it again without that file.",

  // ---- a section (`waiting`, `blocked`, `InterviewResponse.rescan`)
  waitsForSystem: "Apply the C1 draft first: the containers need {system} in the model.",
  waitsForContainers: "dp looks inside the containers of the model, and none of them has code yet. Apply a C2 draft with one first.",
  sameCode: "It has the same code as {name}: dp asks about it there.",
  levelFinal: "{level} is final. Reopen it on the Import page to change it.",
  levelOff: "You chose less detail in step 1. Change that answer to go this deep.",
  nameFirst: "Give the system a name first (step 1).",
  whichSystem: "Say first which system this code belongs to (step 1).",
  scanFirst: "Scan again first: dp has not looked for the parts of {container} yet.",
  rescanStale: "The scan is from an earlier version of dp. A new one finds more to ask about.",
  rescanInputs: "What dp may read has changed since the scan.",
  rescanRoots: "The containers or the left-out folders have changed since the scan.",

  // ---- a save
  /** `file`: interview.json or intake.json. */
  unreadable: "architecture/import/{file} cannot be read, so dp does not write over it: {reason}. Fix or remove that file, then try again.",
  /** The page still scans: that is the way out of a scan result dp cannot use. */
  noPlan: "dp could not make the questions from this scan: {reason}. Scan again. The answers so far are kept.",
  intakeErrors: "The intake has problems, so answers are not saved: {errors}.",
  noSuchCard: "This question is not in the interview any more. Reload the page.",
  changeInModel: "This is in the model already. Change it there.",
  stale: "This question changed since you saw it. Look at it again.",
  notUses: "Say what passes, not “Uses”.",
  whatPasses: "Say what passes between them.",
  sameEnds: "There can be no line between {a} and {b}: they are the same, or one is inside the other.",
  /** The lists of `c2:ask:calls` offer the outside systems too. */
  bothOutside: "{a} and {b} are both outside the system: say which part one of them talks to.",
  /** Of an answer, and of a field of the intake. */
  secret: "This {why}. The answers are committed with the project: remove it.",
  /** A card of the section "bmo". */
  onChecklist: "This question is answered on the checklist.",
  bmoNoContext: "BMO's questions take no text beside them: answer them one by one.",
  /** `InterviewSaveResult.skipped`. */
  notBacked: "dp could not back this one with the code: answer it on its own.",
  empty: "“{label}” is still empty.",
  checklistRefused: "The checklist could not take this question: {reason}",

  // ---- a build
  held: "{name} is not approved and not in the model.",
  /** Two cards name things of different kinds alike (people and systems share one list of names). */
  nameTaken: "The name “{name}” is taken here by another kind of thing. Give one of them another name.",
  noLabel: "This line has no label yet.",
  /** `more`: how many of the answer are not there yet. */
  keyCodeFull: "“{name}” can have {max} key code entries at most. There are {n} without this answer, which adds {more}. Answer it with fewer, or take some off “{name}” first.",
  /** Two lines between the same two, both with one label, are one line. */
  sameLabel: "There is a line with this label between the two already. Give this one another label.",
  draftOpen: "The draft “{title}” made from these answers is still open. Apply it or discard it first.",
  aboutHasNoDraft: "The answers of step 1 go into the C1 draft: build C1.",
  bmoHasNoDraft: "No draft is made from BMO's questions: your answers go on the checklist, and BMO reads them the next time you ask.",
  /** A code path of something BMO found. */
  pathGone: "{path} is not in the code any more, so “{name}” goes into the draft without it.",
  nothingReady: "There is no answer to make a draft of yet.",
  nothingNew: "Every answer of this part is in the model already.",
  onlyHeld: "None of the answers that are left can go into a draft yet.",
  noScan: "Scan the code first: the questions come from the scan.",

  // ---- the hub
  noModel: "The folder “{folder}” holds no model to use. Choose a folder that has architecture/workspace.json, or another way to start.",
} as const;

/** The title of a section. */
export const SECTION_TITLES = {
  about: "About the system",
  c1: "People and systems",
  c2: "Containers",
  c3: "Components",
  inside: "Inside {container}",
  bmo: "Questions from BMO",
} as const;

/** What dp saw, one line each (`InterviewCard.saw`). A thing dp cannot name better stands with the name the scan gave it. */
export const SAW = {
  "service-dependency": "The package {name}",
  "service-host": "The address {name}",
  "external-host": "The address {name}",
  "env-var": "The setting {name}",
  "webhook-route": "The address {name} in the code",
  dockerfile: "A Dockerfile",
  "compose-service": "The service {name} of a compose file",
  datastore: "The service {name} of a compose file",
  queue: "The service {name} of a compose file",
  "k8s-workload": "The workload {name} of a Kubernetes file",
  "package-entry": "The package {name}, which something starts",
  "python-script": "The command {name}",
  "serverless-function": "The function {name}",
  "component-dir": "The folder {name}",
  setting: "{variable} gives {a} the address of {b}",
  starts: "{a} starts after {b}",
  /** {imports}: how many there are, "157 imports". The place beside it is that of the first one. */
  import: "1 import of {b} in {a}",
  imports: "{n} imports of {b} in {a}, the first here",
  owner: "{pattern} belongs to {owner}",
  /** A line of the model that stops at the system itself (`c2:touch`). */
  modelLine: "The line from {a} to {b}: {label}",
  modelLineOnly: "The line from {a} to {b}",
  buildFile: "The build file of {name}",
  /** One that gives itself no name. */
  buildFileOnly: "A build file",
  rootName: "A part with no name of its own: dp calls it {name}",
  // ---- what intake.json holds already, on the cards that only add to it
  closed: "Closed already: {name}",
  leftOut: "Left out already: {name}",
  term: "There already: {term}, {means}",
  more: "{n} more",
  /** Something BMO points to without a quote of what stands there. */
  cite: "BMO points to this place",
} as const;

/** The headings of the second list of packages (`InterviewOption.group`). */
export const ASIDE = { dev: "Used only for development", indirect: "Pulled in by another package" } as const;
/** The heading of the outside systems in the list "ends" (`InterviewOption.group`). A line needs an end that is not under it. */
export const OUTSIDE_GROUP = "Outside systems";
/** Why a folder was left out of the components, beside its name. */
export const SKIPPED = "{files}, left out because of the name {segment}";
