/**
 * The summaries of digests that BMO wrote (COD-13, Wave 22), as they are on the disk.
 *
 *   architecture/import/digests/<id>.summary.md   one that a person accepted for everybody in the project; committed
 *   .dp/digests/proposed/<id>.json                one that nobody accepted yet: the newest of a part, sealed with this computer's key
 *
 * **The first comes with a clone**, so it is read as strictly as it is written: this very form, made of one paragraph of plain text, or it is none.
 * What it says of who accepted it is what the file says, and no more. A proposal goes by its seal: one of another computer, or one that somebody
 * changed, does not exist. The name of either file is made from the ID that is asked for (`stemOf`), and no link is followed.
 *
 * Whether a summary is shown at all goes by the digest it is about: a closed one hides it too (`digests.ts`). Who may keep, accept and discard one
 * is in `assistant/digestKeep.ts`.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { codeOf, isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem, type KeyWords } from "../assistant/localKey.js";
import { secretIn } from "../assistant/redact.js";
import { keyDir } from "../core/credentials.js";
import { ModelError } from "../core/modelEdits.js";
import { FolderProblem, privateFolder } from "../core/privateFolder.js";
import { atomicWrite, isObj, ONE_LINE_BAD, realLoose, UNSEEN } from "../core/util.js";
import * as words from "../shared/digestWords.js";
import { span, stemOf, withMark } from "./digestFacts.js";
import { openDigestFolder, textInPlace, writeIfNew } from "./digestStore.js";

/** More than BMO is asked for, and as much as is kept. */
export const SUMMARY_MAX_CHARS = 1_500;
/** Four bytes for each character, and the head. */
const FILE_MAX_BYTES = 4 * SUMMARY_MAX_CHARS + 2_000;
const NAME_MAX = 100;

interface Summary {
  text: string;
  /** Who accepted it, or asked for it; null: nobody was named. */
  by: string | null;
  /** The fingerprint of the digest it was made from. */
  fingerprint: string;
}
/** `at`: YYYY-MM-DD. */
export interface AcceptedSummary extends Summary {
  at: string;
}
/** `at`: a time in ISO 8601. */
export interface ProposedSummary extends Summary {
  at: string;
  /** Who answered, as the other stored answers have it. */
  backend: string | null;
  model: string | null;
}

/** The same words about the same digest. */
export const sameSummary = (a: Pick<Summary, "text" | "fingerprint">, b: Pick<Summary, "text" | "fingerprint">): boolean => a.text === b.text && a.fingerprint === b.fingerprint;

/**
 * What a person decides about: the text that was shown, what it was made from, and whether it was a proposal or the accepted one. So who discards a
 * proposal never removes the same text that somebody accepted meanwhile. `inPlaceOf`, for a proposal: the accepted summary that it would replace. So
 * who accepts a proposal never writes over one that they were not told of.
 */
export const summaryHash = (state: "proposed" | "accepted", s: Summary & { at: string }, inPlaceOf: AcceptedSummary | null = null): string =>
  createHash("sha256")
    .update(JSON.stringify([state, s.text, s.fingerprint, s.by, s.at, ...(inPlaceOf ? [summaryHash("accepted", inPlaceOf)] : [])]), "utf-8")
    .digest("hex");

/** Bold text and the fence of a block of code. */
const MARKS = /\*{2,}|`{3,}/g;
/** What no file can hold: it would be read back as another text. */
const HALF_A_CHARACTER = /^[\ud800-\udfff]$/;
/**
 * A text of BMO's as one paragraph that is nothing but text, wherever it is shown: no line of its own, no tag, no picture, no link behind other words, nothing in bold,
 * nothing at its start that Markdown takes for a heading, a list, a quote or a block of code, and none of the characters that nobody sees (`UNSEEN`).
 * A bare web address stays: it is shown as it is. What came out of it once stays as it is (a file is read back by the same rules).
 */
export function plainSummary(text: string): string {
  // Halves first: with what is unseen gone from between them, two could become one character.
  const whole = [...text].map((c) => (HALF_A_CHARACTER.test(c) ? "\ufffd" : c)).join("");
  const line = [...whole.replace(UNSEEN, "")].map((c) => (ONE_LINE_BAD.test(c) ? " " : c === "<" ? "‹" : c === ">" ? "›" : c)).join("");
  return (
    line
      .replace(MARKS, "")
      // What was taken out can have brought two others together; a space in their place cannot.
      .replace(MARKS, " ")
      .replace(/\](?=[([:])/g, "] ")
      .replace(/ {2,}/g, " ")
      .replace(/^(?:[\s#*+=|~-]|\d+[.)](?= ))+/, "")
      .trim()
  );
}
/** Whether a stored text is one that dp could have written. */
const isPlain = (text: unknown): text is string => typeof text === "string" && text !== "" && text.length <= SUMMARY_MAX_CHARS && plainSummary(text) === text && secretIn(text) === null;

/** A name, by the same rules. */
const cleanName = (name: string): string | null => plainSummary(plainSummary(name).slice(0, NAME_MAX)) || null;

// ------------------------------------------------------------------ the accepted one

const NOBODY = "?";
const markName = (id: string): string => `summary-${stemOf(id)}`;
/** The name of the file, in `architecture/import/digests/`. */
export const acceptedFile = (id: string): string => `${stemOf(id)}.summary.md`;
const fileOf = (dir: string, id: string): string => path.join(dir, acceptedFile(id));
/** What stands above the text. The ID is that of the part, so the file of another part put under this name is none of this one. */
const headLines = (id: string, by: string, at: string, fingerprint: string): string[] => [
  `# Summary of ${span(id)}`,
  "",
  `- Accepted by: ${by}`,
  `- Accepted on: ${at}`,
  `- Made from the digest: ${fingerprint}`,
  `- ${words.SUMMARY_NOTE}`,
  "",
];
const FINGERPRINT = /^[0-9a-f]{64}$/;

/** The accepted summary of a part, as the project's files have it; null: none, or none in the form that dp writes. */
export function readAccepted(dir: string, id: string): AcceptedSummary | null {
  const got = acceptedIn(dir, id);
  return typeof got === "string" ? null : got;
}

/** What is there under the name of a part's accepted summary: the summary, nothing, or something that is not in the form that dp writes. */
export function acceptedIn(dir: string, id: string): AcceptedSummary | "none" | "not dp's" {
  let bytes: ReturnType<typeof readPlain>;
  try {
    bytes = readPlain(fileOf(dir, id), FILE_MAX_BYTES);
  } catch {
    return "not dp's";
  }
  if (bytes === null) return "none";
  if (!Buffer.isBuffer(bytes)) return "not dp's";
  const file = bytes.toString("utf-8");
  const lines = file.split("\n");
  const after = (n: number, start: string): string => (lines[n]?.startsWith(start) ? lines[n].slice(start.length) : "");
  const [by, at, fingerprint, text] = [after(2, "- Accepted by: "), after(3, "- Accepted on: "), after(4, "- Made from the digest: "), lines[7] ?? ""];
  if ((by !== NOBODY && cleanName(by) !== by) || !/^\d{4}-\d{2}-\d{2}$/.test(at) || !FINGERPRINT.test(fingerprint) || !isPlain(text)) return "not dp's";
  // Written again from what was read, with the mark: whatever else the file holds makes it another one.
  if (acceptedText(id, { text, by: by === NOBODY ? null : by, at, fingerprint }) !== file) return "not dp's";
  return { text, by: by === NOBODY ? null : by, at, fingerprint };
}

const acceptedText = (id: string, s: AcceptedSummary): string | null => withMark(markName(id), [...headLines(id, s.by ?? NOBODY, s.at, s.fingerprint), s.text, ""].join("\n"));

/** Writes the accepted summary of a part. It throws a `ModelError` when it cannot be written, or when the file there is not dp's, or was changed. */
export function writeAccepted(root: string, id: string, s: AcceptedSummary): AcceptedSummary {
  const clean: AcceptedSummary = { ...s, by: s.by === null ? null : cleanName(s.by) };
  const text = acceptedText(id, clean);
  if (text === null || !isPlain(clean.text)) throw new ModelError(words.SUMMARY_NOT_PLAIN);
  let dir: string;
  try {
    dir = openDigestFolder(root, true)!;
  } catch (e) {
    if (e instanceof ModelError) throw e;
    throw new ModelError(words.cannotMake(codeOf(e)));
  }
  const there = textInPlace(fileOf(dir, id), markName(id));
  if (there === "changed" || there === "other") throw new ModelError(words.summaryInTheWay(acceptedFile(id)));
  writeIfNew(fileOf(dir, id), text);
  return clean;
}

/** Removes the accepted summary of a part. The caller has just read it (`readAccepted`), so it is one that dp wrote and nobody changed. */
export function removeAccepted(dir: string, id: string): void {
  try {
    fs.rmSync(fileOf(dir, id), { force: true });
  } catch (e) {
    throw new ModelError(words.cannotRemove(codeOf(e)));
  }
}

// ------------------------------------------------------------------ the proposals

const LEVELS = [".dp", "digests", "proposed"];
/** `.dp/digests/` and what is below it is for this account only. */
const OWN = 1;
const KEY_WORDS: KeyWords = { not: "dp keeps no summary that BMO writes", gone: "the summaries that nobody accepted yet are then gone" };
/** The part is in it: a proposal put under the name of another part is none of that one. */
const purpose = (root: string, id: string): string => ["dp-digest-summary", "1", realLoose(root), id].join("\u0000");
const proposalFile = (dir: string, id: string): string => path.join(dir, `${stemOf(id)}.json`);

/** What BMO proposed for a part on this computer; null: nothing that this computer sealed. It never throws. */
export function readProposal(root: string, id: string): ProposedSummary | null {
  try {
    const dir = privateFolder(root, LEVELS, OWN, false);
    const bytes = dir && readPlain(proposalFile(dir, id), FILE_MAX_BYTES);
    if (!Buffer.isBuffer(bytes)) return null;
    const key = readKey(keyDir(), KEY_WORDS);
    if (!key || !isSealed(key, purpose(root, id), bytes)) return null;
    const v: unknown = JSON.parse(bytes.toString("utf-8"));
    const maybe = (x: unknown): x is string | null => x === null || typeof x === "string";
    if (!isObj(v) || !isPlain(v.text) || typeof v.at !== "string" || typeof v.fingerprint !== "string" || !maybe(v.by) || !maybe(v.backend) || !maybe(v.model)) return null;
    return { text: v.text, by: v.by, at: v.at, fingerprint: v.fingerprint, backend: v.backend, model: v.model };
  } catch {
    return null;
  }
}

/** Keeps a proposal in place of an earlier one. It throws a `ModelError` when it cannot be kept. */
export function writeProposal(root: string, id: string, s: ProposedSummary): ProposedSummary {
  if (!isPlain(s.text)) throw new ModelError(words.SUMMARY_NOT_PLAIN);
  const clean: ProposedSummary = { ...s, by: s.by === null ? null : cleanName(s.by) };
  try {
    const key = keyForWriting(keyDir(), KEY_WORDS);
    const dir = privateFolder(root, LEVELS, OWN, true)!;
    atomicWrite(proposalFile(dir, id), sealed(key, purpose(root, id), JSON.stringify(clean)), 0o600);
    return clean;
  } catch (e) {
    if (e instanceof StoreProblem) throw new ModelError(e.message);
    throw new ModelError(e instanceof FolderProblem ? words.proposalFolder(e.rel, e.code) : words.proposalNotWritten(codeOf(e)));
  }
}

/** Removes the proposal of a part, whoever wrote it: only this account may write in that folder. */
export function removeProposal(root: string, id: string): void {
  try {
    const dir = privateFolder(root, LEVELS, OWN, false);
    if (dir) fs.rmSync(proposalFile(dir, id), { force: true });
  } catch (e) {
    throw new ModelError(e instanceof FolderProblem ? words.proposalFolder(e.rel, e.code) : words.cannotRemove(codeOf(e)));
  }
}
