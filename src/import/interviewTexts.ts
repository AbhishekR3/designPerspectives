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

  // ---- a section (`waiting`, `blocked`, `InterviewResponse.rescan`)
  waitsForSystem: "Apply the C1 draft first: the containers need {system} in the model.",
  waitsForContainers: "dp looks inside the containers of the model, and none of them has code yet. Apply a C2 draft with one first.",
  sameCode: "It has the same code as {name}: dp asks about it there.",
  levelFinal: "{level} is final. Reopen it on the Import page to change it.",
  nameFirst: "Give the system a name first (step 1).",
  whichSystem: "Say first which system this code belongs to (step 1).",
  scanFirst: "Scan again first: dp has not looked for the parts of {container} yet.",
  rescanStale: "The scan is from an earlier version of dp. A new one finds more to ask about.",
  rescanInputs: "What dp may read has changed since the scan.",
  rescanRoots: "The containers or the left-out folders have changed since the scan.",

  // ---- a save
  /** `file`: interview.json or intake.json. */
  unreadable: "architecture/import/{file} cannot be read, so dp does not write over it: {reason}. Fix or remove that file, then try again.",
  intakeErrors: "The intake has problems, so answers are not saved: {errors}.",
  noSuchCard: "This question is not in the interview any more. Reload the page.",
  changeInModel: "This is in the model already. Change it there.",
  stale: "This question changed since you saw it. Look at it again.",
  notUses: "Say what passes, not “Uses”.",
  whatPasses: "Say what passes between them.",
  sameEnds: "There can be no line between {a} and {b}: they are the same, or one is inside the other.",
  secret: "This {why}. The interview is committed with the project: remove it.",
  /** `InterviewSaveResult.skipped`. */
  notBacked: "dp could not back this one with the code: answer it on its own.",
  empty: "“{label}” is still empty.",
  checklistRefused: "The checklist could not take this question: {reason}",

  // ---- a build
  held: "{name} is not approved and not in the model.",
  /** Two cards name things of different kinds alike (people and systems share one list of names). */
  nameTaken: "The name “{name}” is taken here by another kind of thing. Give one of them another name.",
  noLabel: "This line has no label yet.",
  draftOpen: "The draft “{title}” made from these answers is still open. Apply it or discard it first.",
  aboutHasNoDraft: "The answers of step 1 go into the C1 draft: build C1.",
  nothingReady: "There is no answer to make a draft of yet.",
  nothingNew: "Every answer of this part is in the model already.",
  noScan: "Scan the code first: the questions come from the scan.",

  // ---- the hub
  noModel: "The folder “{folder}” holds no model to use. Choose a folder that has architecture/workspace.json, or another way to start.",
} as const;
