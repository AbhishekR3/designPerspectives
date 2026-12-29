// "What the prompt holds" of BMO's preview (Wave 19): the blocks of a prompt in plain words, and who can read in dp what each holds. Pure.

import { OBSERVED_CALL_LABEL, type BmoPackInfo } from "../../../src/shared/types.js";
import { seenAs, type Seen } from "./visibilityText.js";

/** The name of each block the server can place (`BLOCK_ORDER` in src/assistant/prompts.ts); a test keeps the two together. */
export const BLOCK_WORDS: Record<string, string> = {
  manifest: "A list of what follows",
  lens: "The lens",
  "earlier-conversation": "Your chat before this",
  intake: "The form About this system",
  container: "The container",
  model: "The model",
  feedback: "Earlier answers and decisions about the import",
  "person-context": "Texts and files people named for the import",
  "must-not-open": "Files it must not open",
  description: "Your description",
  relationships: "Lines without a label",
  subject: "What it is about",
  "key-code": "Key code",
  imports: "Imports with several matches",
  ends: "The two ends of the line",
  [OBSERVED_CALL_LABEL]: "The call: observed, masked by field name only",
  objects: "Parts of the model",
  context: "The model around it",
  draft: "The draft",
  changes: "What the draft changes",
  lint: "What dp's checks say",
  findings: "Findings",
  coupling: "Coupling figures",
  decisions: "Decisions",
  notes: "Notes",
  stickies: "Sticky notes",
  comments: "Comments",
  "attached-files": "Attached files",
  facts: "Facts from the code scan",
  digests: "Digests of the code",
  code: "Code",
  docs: "Docs of the project",
  help: "dp's own help",
  roles: "The project's roles",
  "evidence-digest": "What the code scan found",
  "earlier answers from BMO, not verified": "BMO's earlier answers",
  "open-questions": "Open questions",
  "other-parts": "The other parts of this question",
  part: "Which part this is",
  characteristics: "Characteristics",
  "to-check": "What it is asked to check",
  question: "Your question",
  told: "Your answers so far",
  "bmo-earlier": "What BMO said and asked before",
  round: "Which part this round is about",
};

export interface BlockRow {
  name: string;
  words: string;
  items: number;
  /** Who can read in dp what the block holds; null where that says nothing (sign-in off, a text dp wrote itself). */
  seen: Seen | null;
}

export const blockRows = (pack: Pick<BmoPackInfo, "blocks">): BlockRow[] =>
  pack.blocks.map((b) => ({ name: b.name, words: Object.hasOwn(BLOCK_WORDS, b.name) ? BLOCK_WORDS[b.name]! : b.name, items: b.items, seen: b.seenBy ? seenAs(b.seenBy) : null }));
