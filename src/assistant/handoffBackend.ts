/**
 * The handoff backend (COD-02, built first): dp calls no model. It writes BMO's prompt to
 * `architecture/import/handoff/`, a person gives `prompt.md` to their own coding agent ("Read this file and
 * follow it"), the agent writes `result.json` next to it, and dp checks that file with the same `validate`
 * as any other backend's answer.
 *
 * Files written (atomically, with mode 0600, since a prompt can hold a value sent as it is or named by the "not a secret"
 * list, and with no dates or other varying content, so the same prompt gives the same files):
 * - `prompt.md`: the instructions (system text) and the material (user text) in one file;
 * - `handoff.json`: which task, template (`id@version`) and prompt the folder is for, and the prompt's hash;
 * - `schema.json`: the JSON Schema of the result (import files, decisions, and the cited statements of a text answer);
 * - `evidence-digest.md`, `intake.json`, `feedback.json`: copies of the material (import turns), redacted;
 * - `answers.json` (one part of a level, Wave 15b): what the prompt was told of the guided import and the feedback, masked, and which
 *   candidates it left out because people had said no to them. `readTold` gives it back when the reply is read, so an answer saved
 *   meanwhile, there or on the checklist, does not make the reply one to another prompt;
 * - `found.json` (Wave 14b): which pieces of files a search found for the prompt, by path and lines. `readFound` gives them back when the
 *   reply is read, so a change in some other file, which could change what the search finds, does not make the reply one to another prompt.
 * - `digests.json` (Wave 22): which digests of the code the prompt has, how they stood and what they were made from, and the text of the map. The seal of this
 *   computer (`localKey.ts`) covers it with the prompt's hash, so one that came with a copied folder says nothing. `readDigests` gives it back when
 *   the reply is read: a digest that went out of date meanwhile does not make the reply one to another prompt. Beside the digest that BMO was to
 *   summarise it also has what the reply is checked against (`readWrittenPrompt`): the code in that prompt can be another one by then.
 * - `call.json` (Wave 29): the observed call of the prompt, masked and redacted, exactly as the preview showed it: it can have left the run log
 *   when the reply is read (`readWrittenCall`). The owner decided that a masked call may stand in this folder until its answer is read, so
 *   `clearCallHandoff` takes it, with the prompt and the answer, out of BMO's folder: the routes, the command backend and `dp serve` call it.
 * Files of an earlier handoff that this one does not write are removed, `result.json` included: a result
 * belongs to the prompt it was written for. In BMO's own folder an answer that nobody has read is not lost that way (`answerThere`): it
 * stays when the prompt it answers is written again (`keepResult`), and before another prompt takes its place the routes and `dp bmo run`
 * ask (`unreadAnswer`). `handoff.json` notes the answer that dp read and used (`taken`), or could not use (`refused`): that one makes room.
 * One beside a `handoff.json` with neither mark is unread. An answer is taken for the one to this prompt only beside a `handoff.json` with the
 * seal of this computer: whoever makes a repository can work out a prompt, and put an answer to it into this folder. The command backend starts
 * with an empty folder and asks nothing.
 *
 * `readHandoffResult` reads `result.json` (a plain file of at most `MAX_ANSWER_BYTES`), and `handoffBackend`
 * presents it as a `Backend`, refusing a result written for another prompt. A text answer read this way is
 * checked like a direct one: the task's `validate`, then the citation check (`citations.ts`) against the pack the
 * prompt was built from.
 *
 * The `...At` functions do the same in any folder (the evaluation writes one folder per case under `.dp/bmo/eval/preview/`);
 * the project's own functions call them with `handoffDir`.
 *
 * BMO's own handoff (Wave 25a: every task that is not an import, the chat included) uses `architecture/import/handoff/bmo/`
 * (`bmoHandoffDir`): inside the import handoff's folder, so the same `.gitignore` line keeps it out of git, but apart from
 * it, so writing one never removes the other's files and the Import page never sees this manifest. `openHandoffDir` and
 * `openBmoHandoffDir` refuse a folder on the way that is a link or not a folder: a repository can hold one that leads into another
 * project, and a prompt holds code and what people typed. A pasted reply goes through `pastedBackendAt`, with the
 * same checks as `result.json`.
 *
 * A turn of a stored conversation (Wave 33) is written with a tag (`HandoffOptions.tag`): the answer says in its field `dp` which
 * prompt it answers. The folder is shared by everyone in the project, and an agent that still works on an earlier prompt may
 * write its `result.json` after a new prompt is there. `takeTag` reads the field and takes it out before the answer is checked.
 * The tag is in the text around the prompt, not in the prompt, so no hash changes; without it the files are as they always were.
 * Once the answer of such a turn was taken, `clearBmoHandoff` empties the folder: the conversation is private, the folder is not.
 * When the conversation goes, or the person's account, `clearBmoHandoffOf` does. The tag tells whose the prompt is, also when nothing is
 * left of the conversation; a prompt without one (every other task, the command backend) says nothing of who asked for it. A prompt about an
 * observed call has a tag too, and is cleared in the same way: it is no conversation, but it is as private.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cleanRel } from "../core/codeFiles.js";
import { keyDir } from "../core/credentials.js";
import { atomicWrite, isObj, isTempOf, readPlainFile, realLoose, stableJson } from "../core/util.js";
import { builtFor } from "../shared/hidingWords.js";
import { importDir } from "../import/intake.js";
import { parseInterviewData, type InterviewForPrompt } from "../import/interviewPrompt.js";
import { openImportFolder } from "../import/plainFolder.js";
import type { HandoffManifest } from "../shared/types.js";
import { BmoError, promptHash, type Backend } from "./backend.js";
import { FOUND_PIECES_MAX, type FoundPiece } from "./codeExcerpts.js";
import type { KeptDigests } from "./digestPack.js";
import { isSealed, keyForWriting, readKey, readPlain, sealed, StoreProblem } from "./localKey.js";
import { oneRow } from "./modelText.js";
import { readShownCall, type CallShown } from "./observedCall.js";
import { BMO_HANDOFF_FOLDER, HANDOFF_FOLDER, PROMPT_VERSION } from "./prompts.js";
import type { Found } from "./runTask.js";
import { answerSchema, extractJson, MAX_ANSWER_BYTES, TASK_IDS, TOLD_FILE, type BuiltPrompt, type Task, type TaskId, type TaskOutput } from "./tasks.js";

export const RESULT_FILE = "result.json";
export const MANIFEST_FILE = "handoff.json";
const FOUND_FILE = "found.json";
const DIGESTS_FILE = "digests.json";
const CALL_FILE = "call.json";
/** Every file name the handoff folder may hold; only these are ever written or removed. */
export const HANDOFF_FILES = ["prompt.md", MANIFEST_FILE, "schema.json", "evidence-digest.md", "intake.json", "feedback.json", TOLD_FILE, FOUND_FILE, DIGESTS_FILE, CALL_FILE, RESULT_FILE] as const;

export type { HandoffManifest };

/** The mode of every file a handoff folder gets: the owner only, as the run log and the "not a secret" list. */
export const HANDOFF_FILE_MODE = 0o600;

export const handoffDir = (projectDir: string): string => path.join(importDir(projectDir), "handoff");

/** BMO's own handoff folder of a project (BMO_HANDOFF_FOLDER). */
export const bmoHandoffDir = (projectDir: string): string => path.join(handoffDir(projectDir), "bmo");

const refusedAs =
  (say: (folder: string) => string) =>
  (folder: string): BmoError =>
    new BmoError("refused", say(folder));

/** The Import page's handoff folder, for writing (`make`) and for reading: `import/` and `handoff/` must be plain folders (`plainFolder.ts`). */
export const openHandoffDir = (projectDir: string, make: boolean): string | null =>
  openImportFolder(
    projectDir,
    ["handoff"],
    make,
    refusedAs(
      (folder) => `${folder} is a link or a file, not a plain folder of this project, so dp writes no prompt there and reads no answer from it. Make it a plain folder, then create the prompt again.`,
    ),
  );

/** BMO's handoff folder: every folder below `architecture/` must be a plain one. */
export const openBmoHandoffDir = (projectDir: string, make: boolean): string | null =>
  openImportFolder(
    projectDir,
    ["handoff", "bmo"],
    make,
    refusedAs((folder) => `${folder} must be a plain folder (not a link or a file), so BMO writes no handoff there.`),
  );

/** Far more than what one prompt is told can take (`ANSWERS_MAX`, five texts of the general context, some file names). */
const TOLD_MAX_BYTES = 1024 * 1024;

/**
 * What the prompt in BMO's handoff folder was told of the guided import, or null: another kind of prompt, none, or not a file dp wrote.
 * Whoever reads the reply builds the prompt again with it (`PlanOptions.interview`), and the prompt's hash says whether it is the same one.
 */
export function readTold(projectDir: string): InterviewForPrompt | null {
  try {
    const dir = openBmoHandoffDir(projectDir, false);
    const file = dir && path.join(dir, TOLD_FILE);
    const st = file ? fs.lstatSync(file) : null;
    if (!file || !st?.isFile() || st.size > TOLD_MAX_BYTES) return null;
    const told = parseInterviewData(JSON.parse(fs.readFileSync(file, "utf-8")));
    return told && { rejected: [], feedback: [], ...told };
  } catch {
    return null;
  }
}

/** Far more than the pieces of one prompt take. */
const FOUND_MAX_BYTES = 256 * 1024;

/**
 * The pieces that a search found for the prompt in BMO's handoff folder, or null: it has none, or this is not a file dp wrote. They say only
 * where to read: whoever builds the prompt with them reads the files through the gate again, and the prompt's hash says whether it is the same.
 */
export function readFound(projectDir: string): Found | null {
  try {
    const dir = openBmoHandoffDir(projectDir, false);
    const bytes = dir && readPlain(path.join(dir, FOUND_FILE), FOUND_MAX_BYTES);
    const v: unknown = Buffer.isBuffer(bytes) ? JSON.parse(bytes.toString("utf-8")) : null;
    if (!isObj(v) || !Array.isArray(v.pieces) || v.pieces.length > FOUND_PIECES_MAX) return null;
    const line = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;
    const pieces = v.pieces.map((p: unknown): FoundPiece | null => {
      if (!isObj(p) || typeof p.path !== "string" || !line(p.first) || !line(p.last) || !line(p.line)) return null;
      if (!Array.isArray(p.words) || !p.words.every((w) => typeof w === "string")) return null;
      return { path: p.path, first: p.first, last: p.last, line: p.line, words: p.words };
    });
    return pieces.every((p) => p !== null && cleanRel(p.path) === p.path) ? { pieces: pieces as FoundPiece[] } : null;
  } catch {
    return null;
  }
}

/** More than the largest prompt takes, with what its cites are checked against. */
const DIGESTS_MAX_BYTES = 16 * 1024 * 1024;
const DIGEST_KEY_WORDS = { not: "dp does not keep which digests a prompt had", gone: "the reply to a prompt that is written now may then have to be asked for again" };
const digestsPurpose = (projectDir: string): string => ["dp-bmo-handoff-digests", "1", realLoose(projectDir)].join("\u0000");

/** What of a prompt its reply is checked against. The rest of the prompt is the same whenever it is built. */
export interface WrittenPrompt extends Pick<BuiltPrompt, "user" | "attachments" | "estTokens"> {
  pack: Pick<BuiltPrompt["pack"], "index" | "info" | "placed">;
}
/** A text of a cite index that is longer is written down once: that of a part with many lines stands there for each object it names. */
const TEXT_ONCE = 200;
/** The maps and sets of a cite index as JSON, and back. `texts`: the long texts, in the order of their numbers. */
const toJson = (texts: Map<string, number>) => (_: string, v: unknown) => {
  if (typeof v === "string" && v.length > TEXT_ONCE) return { $text: texts.get(v) ?? texts.set(v, texts.size).size - 1 };
  return v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : v;
};
const fromJson = (texts: readonly string[]) => (_: string, v: unknown) =>
  // The seal says that `toJson` made these.
  !isObj(v) ? v : typeof v.$text === "number" ? texts[v.$text] : Array.isArray(v.$map) ? new Map(v.$map as [unknown, unknown][]) : Array.isArray(v.$set) ? new Set(v.$set) : v;

/** `DIGESTS_FILE` for a prompt, or null when this computer can seal nothing: the digests then count as they stand when the reply is read. `prompt`: for the reply to a summary. */
function digestsFile(projectDir: string, hash: string, digests: KeptDigests, prompt: WrittenPrompt | null): string | null {
  try {
    const make = (more: object): string => sealed(keyForWriting(keyDir(), DIGEST_KEY_WORDS), digestsPurpose(projectDir), JSON.stringify({ hash, digests, ...more })).toString("utf-8");
    const texts = new Map<string, number>();
    const text = prompt && JSON.stringify(prompt, toJson(texts));
    const all = text === null ? null : make({ prompt: text, texts: [...texts.keys()] });
    return all !== null && Buffer.byteLength(all, "utf-8") <= DIGESTS_MAX_BYTES ? all : make({});
  } catch (e) {
    if (e instanceof StoreProblem) return null;
    throw e;
  }
}

/** Which digests the prompt in BMO's handoff folder has, as they stood when this computer wrote it; null: it says none, or nothing that counts here. */
export const readDigests = (projectDir: string): KeptDigests | null => readSealedDigests(projectDir)?.digests ?? null;

/** The prompt there that asks for the summary of a digest, as it was written; null: another one, or nothing that counts here. */
export function readWrittenPrompt(projectDir: string): { digests: KeptDigests; prompt: WrittenPrompt } | null {
  const { digests, prompt } = readSealedDigests(projectDir) ?? {};
  return digests && prompt ? { digests, prompt } : null;
}

function readSealedDigests(projectDir: string): { digests: KeptDigests; prompt?: WrittenPrompt } | null {
  try {
    const dir = openBmoHandoffDir(projectDir, false);
    const bytes = dir && readPlain(path.join(dir, DIGESTS_FILE), DIGESTS_MAX_BYTES);
    if (!dir || !Buffer.isBuffer(bytes)) return null;
    const key = readKey(keyDir(), DIGEST_KEY_WORDS);
    if (!key || !isSealed(key, digestsPurpose(projectDir), bytes)) return null;
    // The seal says that `digestsFile` wrote these bytes here.
    const { hash, digests, prompt, texts } = JSON.parse(bytes.toString("utf-8")) as { hash: string; digests: KeptDigests; prompt?: string; texts?: string[] };
    if (hash !== readManifestAt(dir)?.hash) return null;
    return { digests, ...(prompt === undefined ? {} : { prompt: JSON.parse(prompt, fromJson(texts ?? [])) as WrittenPrompt }) };
  } catch {
    return null;
  }
}

/** More than the two messages of a call take as JSON (testSession.ts keeps at most 1 MB of each body). */
const CALL_MAX_BYTES = 16 * 1024 * 1024;

/** Whether a prompt there is about an observed call. */
const isCallPrompt = (m: HandoffManifest | null): boolean => !!m?.template?.startsWith("explain-call@");

/** The same by the first line of `prompt.md` (`handoffPrompt`): an agent can have removed or changed the manifest beside it. */
const CALL_TITLE = /^# BMO: [^\n]*\(`explain-call@\d+`\)/;

/** Whether an answer cites an observed call. No other prompt takes such a cite, so it is about one, whatever lies beside it. */
function citesCall(raw: string): boolean {
  try {
    const v: unknown = JSON.parse(extractJson(raw));
    return isObj(v) && Array.isArray(v.statements) && v.statements.some((s) => isObj(s) && Array.isArray(s.cites) && s.cites.some((c) => isObj(c) && c.kind === "call"));
  } catch {
    return false;
  }
}

/**
 * The observed call as the prompt in BMO's handoff folder has it, or null: another prompt, one that this computer did not write, or not a file
 * dp wrote. Whoever reads the reply builds the prompt again with it, and the prompt's hash says whether it is the same one.
 */
export function readWrittenCall(projectDir: string): CallShown | null {
  try {
    const dir = openBmoHandoffDir(projectDir, false);
    const manifest = dir && readManifestAt(dir);
    if (!manifest || !isCallPrompt(manifest) || !writtenHere(projectDir, manifest)) return null;
    const bytes = readPlain(path.join(dir, CALL_FILE), CALL_MAX_BYTES);
    return Buffer.isBuffer(bytes) ? readShownCall(JSON.parse(bytes.toString("utf-8"))) : null;
  } catch {
    return null;
  }
}

/**
 * Remove the prompt about an observed call from BMO's handoff folder, with its answer, and an answer about a call that lies beside another prompt;
 * the prompt of anything else stays, and so does an answer to it. "unread": nobody has read the answer that would go, so with `keepUnread`
 * nothing was removed. BmoError when the folder is no plain one: dp wrote nothing there.
 */
export function clearCallHandoff(projectDir: string, keepUnread = false): "cleared" | "unread" | "none" {
  const dir = openBmoHandoffDir(projectDir, false);
  if (!dir) return "none";
  const manifest = readManifestAt(dir);
  const text = readPlainFile(path.join(dir, "prompt.md"))?.toString("utf-8") ?? "";
  const prompt = isCallPrompt(manifest) || CALL_TITLE.test(text);
  let raw: string | null;
  try {
    raw = readHandoffResultAt(dir)?.raw ?? null;
  } catch {
    raw = null; // dp cannot read it, now or later
  }
  const names = raw === null ? null : tagIn(raw);
  // Another prompt is named by its tag. This one's is in its text too, for when the manifest does not have it any more.
  const toThis = names === null || !TAG.test(names) || names === manifest?.tag || text.includes(names);
  const goes = raw !== null && ((prompt && toThis) || citesCall(raw));
  if (keepUnread && raw !== null && goes) {
    const hash = resultHash(raw);
    // One that was refused because it is for another prompt is still the answer to that one.
    if (hash !== manifest?.taken && !(toThis && hash === manifest?.refused)) return "unread";
  }
  if (prompt) emptyFolder(projectDir, dir, manifest, raw !== null && !goes);
  // Without its prompt: dp was stopped while it wrote one, or an agent finished after another prompt took the place of its own.
  else removeFiles(dir, goes ? [CALL_FILE, RESULT_FILE] : [CALL_FILE]);
  return prompt || goes ? "cleared" : "none";
}

/**
 * Remove every file of dp's own names from BMO's handoff folder, whatever a manifest there says: for a command run, which had the folder to
 * itself, and whose program can have changed any of them.
 */
export function emptyBmoHandoff(projectDir: string): void {
  const dir = openBmoHandoffDir(projectDir, false);
  if (dir) removeFiles(dir, HANDOFF_FILES);
}

/** Remove these files, and the temporary ones that a stopped dp left there. Each is tried before the first problem is thrown. A link goes itself, never what it leads to. */
function removeFiles(dir: string, names: readonly string[]): void {
  const problems: unknown[] = [];
  const left = fs.readdirSync(dir).filter((name) => isTempOf(name, HANDOFF_FILES) && fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })?.isFile());
  for (const name of [...names, ...left]) {
    try {
      // dp writes no folder there: one that a project brings stays, and stops nothing.
      if (fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })?.isDirectory()) continue;
      fs.rmSync(path.join(dir, name), { force: true });
    } catch (e) {
      problems.push(e);
    }
  }
  if (problems.length) throw problems[0];
}

/** What `POST /api/bmo/handoff` and `dp bmo run --yes-send` (backend handoff) write: BMO's handoff folder for one prompt. */
export function writeBmoHandoff<I>(projectDir: string, task: Task<I>, built: BuiltPrompt, opts: Omit<HandoffOptions, "folder"> = {}): HandoffManifest {
  const dir = openBmoHandoffDir(projectDir, true)!;
  const { user, attachments, estTokens, pack } = built;
  const prompt = task.id === "digest-summary" ? { user, attachments, estTokens, pack: { index: pack.index, info: pack.info, placed: pack.placed } } : null;
  const digests = opts.digests ? digestsFile(projectDir, promptHash(built.system, user), opts.digests, prompt) : null;
  const beside = { ...(digests === null ? {} : { [DIGESTS_FILE]: digests }), ...(opts.call ? { [CALL_FILE]: stableJson(opts.call) } : {}) };
  return writeFolder(dir, task, built, { ...opts, folder: BMO_HANDOFF_FOLDER }, beside, projectDir);
}

const SEAL_KEY_WORDS = { not: "dp does not mark the prompts it writes for your own agent", gone: "dp then asks before it writes over an answer that lies there" };
/** The seal of this computer on a prompt it wrote into BMO's handoff folder of this project; undefined where it can seal nothing. */
function sealFor(projectDir: string, { hash, tag }: Pick<HandoffManifest, "hash" | "tag">): string | undefined {
  try {
    const purpose = ["dp-bmo-handoff", "1", realLoose(projectDir)].join("\u0000");
    return (JSON.parse(sealed(keyForWriting(keyDir(), SEAL_KEY_WORDS), purpose, JSON.stringify({ hash, tag: tag ?? null })).toString("utf-8")) as { seal: string }).seal;
  } catch (e) {
    if (e instanceof StoreProblem) return undefined;
    throw e;
  }
}
/** Whether this computer wrote the prompt there. False where it can seal nothing: then a person is asked. */
export const writtenHere = (projectDir: string, manifest: HandoffManifest | null): boolean => manifest?.seal !== undefined && manifest.seal === sealFor(projectDir, manifest);

/**
 * Remove the files of BMO's handoff folder when they are still those of the prompt with this hash and tag: a prompt someone else
 * wrote there meanwhile stays, and so does an answer that names another prompt. The manifest goes last, so an interrupted removal can be done again.
 * Beside an answer that stays it gives way to one that names no prompt: what says that the folder is this computer's (`answerThere`).
 * Whether the prompt was there, and is gone now.
 */
export function clearBmoHandoff(projectDir: string, hash: string, tag?: string): boolean {
  const dir = openBmoHandoffDir(projectDir, false);
  const manifest = dir ? readManifestAt(dir) : null;
  if (!dir || !manifest || manifest.hash !== hash || manifest.tag !== tag) return false;
  emptyFolder(projectDir, dir, manifest, namesAnother(dir, manifest));
  return true;
}

/** `stays`: the answer there is for another prompt. */
function emptyFolder(projectDir: string, dir: string, manifest: HandoffManifest | null, stays: boolean): void {
  removeFiles(
    dir,
    HANDOFF_FILES.filter((name) => name !== MANIFEST_FILE && !(stays && name === RESULT_FILE)),
  );
  const seal = stays && writtenHere(projectDir, manifest) ? sealFor(projectDir, { hash: "" }) : undefined;
  if (!manifest || seal === undefined) return fs.rmSync(path.join(dir, MANIFEST_FILE), { force: true });
  const { task, promptVersion, output } = manifest;
  atomicWrite(path.join(dir, MANIFEST_FILE), stableJson({ task, promptVersion, output, hash: "", seal, files: [RESULT_FILE] }), HANDOFF_FILE_MODE);
}

/** Whether the answer in the folder says that it is for another prompt: an agent can finish after a new prompt took the place of its own. */
function namesAnother(dir: string, manifest: HandoffManifest): boolean {
  try {
    const there = readHandoffResultAt(dir);
    const names = there && tagIn(there.raw);
    return names !== null && names !== manifest.tag;
  } catch {
    return false;
  }
}

/**
 * Remove them when the prompt there is this person's (`ownerOf`, conversations.ts) and `gone` says that its conversation is not stored any
 * more: it holds what they said. `gone` gets the conversation's ID, undefined for a first question, which is stored with its answer.
 */
export function clearBmoHandoffOf(projectDir: string, owner: string, gone: (conversation: string | undefined) => boolean): void {
  const dir = openBmoHandoffDir(projectDir, false);
  const manifest = dir ? readManifestAt(dir) : null;
  if (manifest?.tag !== undefined && manifest.tag === tagOf(manifest.hash, owner) && gone(manifest.conversation)) clearBmoHandoff(projectDir, manifest.hash, manifest.tag);
}

/**
 * The tag of a prompt in a person's conversation: enough of a hash to tell it from every other one in a project. It covers whose
 * conversation it is (`ownerOf`, conversations.ts), so two people who ask the very same question do not take each other's answer.
 */
const TAG_CHARS = 12;
const TAG = new RegExp(`^[0-9a-f]{${TAG_CHARS}}$`);
export const tagOf = (hash: string, owner: string): string => createHash("sha256").update(`dp-handoff\u0000${hash}\u0000${owner}`, "utf-8").digest("hex").slice(0, TAG_CHARS);
/** The field of an answer that holds the tag. */
export const TAG_FIELD = "dp";

/**
 * Whether an answer names the prompt with this tag, and the answer without the field (as it came when it has none, or is no JSON
 * object: the task's own check then says what is wrong).
 */
export function takeTag(raw: string, wanted: string): { text: string; tag: "right" | "wrong" | "none" } {
  let v: unknown;
  try {
    v = JSON.parse(extractJson(raw));
  } catch {
    return { text: raw, tag: "none" };
  }
  if (!isObj(v) || !Object.hasOwn(v, TAG_FIELD)) return { text: raw, tag: "none" };
  const { [TAG_FIELD]: tag, ...answer } = v;
  return { text: JSON.stringify(answer), tag: tag === wanted ? "right" : "wrong" };
}

/** The tag an answer gives itself, or null: none, or it is no JSON (yet). */
function tagIn(raw: string): string | null {
  try {
    const v: unknown = JSON.parse(extractJson(raw));
    const tag = isObj(v) ? v[TAG_FIELD] : undefined;
    return typeof tag === "string" ? tag : null;
  } catch {
    return null;
  }
}

/** Whether a text is an answer at all: a JSON object, which can lack its tag and nothing else. */
export function holdsAnswer(raw: string): boolean {
  try {
    return isObj(JSON.parse(extractJson(raw)));
  } catch {
    return false;
  }
}

/** What prompt.md asks for besides the answer itself when the prompt is tagged. */
const tagSection = (tag: string): string =>
  `Add one more field at the top level of that JSON object: \`"${TAG_FIELD}": "${tag}"\`. It says which prompt this answers; dp takes it out before it checks the rest.`;

/** The answer's schema with the tag as one more field that must be there. */
function withTag(schema: object, tag: string): object {
  const s = schema as { required?: string[]; properties?: object };
  return { ...schema, required: [TAG_FIELD, ...(s.required ?? [])], properties: { [TAG_FIELD]: { type: "string", const: tag }, ...s.properties } };
}

/** The one line a person gives their own agent or chat app for BMO's handoff. */
export const BMO_HANDOFF_INSTRUCTION = `Read ${BMO_HANDOFF_FOLDER}/prompt.md and follow it; write your answer to ${BMO_HANDOFF_FOLDER}/${RESULT_FILE}.`;

function resultSection({ output, answers }: { output: TaskOutput; answers?: { shape: string } }): string {
  if (output === "import-file")
    return [
      "Write one import file (JSON) to `result.json`. It must follow `schema.json` in this folder. dp checks it when it is loaded; if it has problems, dp lists them in a form you can paste back to the agent, and nothing reaches the model until a person accepts it in a draft.",
    ].join("\n");
  if (output === "decision")
    return 'Write one JSON object to `result.json`: `{"title": ..., "context": ..., "decision": ..., "alternatives": [{"name": ..., "whyNot": ...}], "affects": [IDs]}`, following `schema.json` in this folder. dp adds it to the draft as a proposed decision when a person accepts it.';
  const shape = answers?.shape ?? '{"statements": [{"text", "cites": [{"kind","ref","lines","quote"}]}], "unknowns": [...]}';
  return `Write one JSON object to \`result.json\` following \`schema.json\`: ${shape}. Cite only the material in this file; dp checks every cite and holds back statements about the model, code, docs or decisions without a valid one.`;
}

export interface HandoffOptions {
  /** The template that built the prompt, `id@version`: shown in the heading of `prompt.md` and kept in `handoff.json`. */
  template?: string;
  /** The folder `prompt.md` names (relative to the project or the folder holding `.dp/`); default HANDOFF_FOLDER. */
  folder?: string;
  /** Ask for this tag (`tagOf`) in the answer: a turn of a stored conversation. */
  tag?: string;
  /** The stored conversation this prompt is a turn of: kept in `handoff.json` (`clearBmoHandoffOf`). */
  conversation?: string;
  /** The prompt is for a chat app that opens and writes no file (Wave 15b): the text is the prompt alone. Built with the variant "direct". */
  chat?: true;
  /** The role this prompt was built for (Wave 19, `BmoPreview.builtFor`): one line above everything, for the person. It is no part of the prompt's hash. */
  builtFor?: string;
  /** What a search found for this prompt (`Planned.found`): kept beside it (`readFound`). */
  found?: Found | undefined;
  /** Which digests this prompt has (`Planned.digests`): BMO's own handoff keeps them beside it (`readDigests`). */
  digests?: KeptDigests | undefined;
  /** The observed call this prompt is about (`Planned.call`): BMO's own handoff keeps it beside it (`readWrittenCall`). */
  call?: CallShown | undefined;
  /**
   * Keep `result.json` when the folder was written for the same prompt before (same hash and tag), unless dp read it already (`noteTaken`,
   * `noteRefused`). "unsealed": also where dp cannot tell that it wrote that prompt, because the person was asked and wants to read the answer.
   */
  keepResult?: boolean | "unsealed";
}

/** The text of `prompt.md`: a short note for the person and the agent, the result format, the instructions, the material. */
export function handoffPrompt<I>(task: Task<I>, built: BuiltPrompt, opts: HandoffOptions = {}): string {
  if (opts.chat) return `${built.system.trimEnd()}\n\n${built.user}`;
  const t = opts.template;
  const folder = opts.folder ?? HANDOFF_FOLDER;
  const git = folder === HANDOFF_FOLDER || folder.startsWith(`${HANDOFF_FOLDER}/`) ? "dp lists it in `architecture/import/.gitignore`" : "it is inside `.dp/`, which dp keeps out of git";
  return [
    `# BMO: ${task.title}${t ? ` (\`${t}\`)` : ""}`,
    "",
    `Read this file and follow it; write the result to \`result.json\` in this folder (\`${folder}/\`).`,
    "",
    ...(opts.builtFor === undefined ? [] : [oneRow(builtFor(opts.builtFor)), ""]),
    `This file was written by designPerspectives (dp) for the task \`${task.id}\`${t ? `, template \`${t}\`` : ""}, prompt version ${task.promptVersion}. It has three parts: the result to write, the instructions, and the material in fenced data blocks. Run it in your own coding agent, then load the result in dp. This folder (\`${folder}/\`) can hold excerpts of your code, so it is not committed to git: ${git}.`,
    "",
    "## The result",
    "",
    resultSection(task),
    "",
    ...(opts.tag ? [tagSection(opts.tag), ""] : []),
    "If you cannot write files (a chat app in a browser or on a desktop), reply with the same JSON as one fenced ```json block and nothing else: no text before or after it, and the whole answer in that one block.",
    "",
    "## Instructions",
    "",
    built.system.trimEnd(),
    "",
    "## Material",
    "",
    built.user.trimEnd(),
    "",
  ].join("\n");
}

/**
 * Write the handoff folder for a prompt built with `variant: "handoff"`. Returns the manifest. Files from an
 * earlier handoff that are not part of this one (and any `result.json`) are removed. Throws `BmoError` when the folder is not a
 * plain one (`openHandoffDir`).
 */
export function writeHandoff<I>(projectDir: string, task: Task<I>, built: BuiltPrompt, opts: HandoffOptions = {}): HandoffManifest {
  return writeFolder(openHandoffDir(projectDir, true)!, task, built, opts);
}

/** `writeHandoff` into the folder `dir` (made when missing). Keeping it out of git is the caller's job. */
export function writeHandoffAt<I>(dir: string, task: Task<I>, built: BuiltPrompt, opts: HandoffOptions = {}): HandoffManifest {
  return writeFolder(dir, task, built, opts);
}

/** `projectDir`: for BMO's own folder, whose manifest is sealed. */
function writeFolder<I>(dir: string, task: Task<I>, built: BuiltPrompt, opts: HandoffOptions, beside: Readonly<Record<string, string>> = {}, projectDir?: string): HandoffManifest {
  const files = new Map<string, string>(Object.entries(beside));
  const hash = promptHash(built.system, built.user);
  files.set("prompt.md", handoffPrompt(task, built, opts));
  const schema = built.schema ?? answerSchema(task.output);
  if (schema) files.set("schema.json", stableJson(opts.tag ? withTag(schema, opts.tag) : schema));
  for (const [name, text] of Object.entries(built.handoffFiles ?? {})) {
    if (!(HANDOFF_FILES as readonly string[]).includes(name) || name === RESULT_FILE || name === MANIFEST_FILE || name === "prompt.md" || name === "schema.json") {
      throw new BmoError("refused", `The handoff cannot write "${name}".`);
    }
    files.set(name, text);
  }
  if (opts.found) files.set(FOUND_FILE, stableJson(opts.found));
  const manifest: HandoffManifest = {
    task: task.id,
    promptVersion: task.promptVersion,
    ...(opts.template ? { template: opts.template } : {}),
    output: task.output,
    hash,
    ...(opts.tag ? { tag: opts.tag } : {}),
    ...(opts.conversation ? { conversation: opts.conversation } : {}),
    files: [...files.keys(), MANIFEST_FILE].sort(),
  };
  const there = answerThere(dir, manifest, projectDir);
  const seal = projectDir === undefined ? undefined : sealFor(projectDir, manifest);
  const keep = there === "names-it" || (there === "beside-it" && !!opts.keepResult) || (there === "unsealed" && opts.keepResult === "unsealed");
  files.set(MANIFEST_FILE, stableJson({ ...manifest, ...(seal === undefined ? {} : { seal }) }));
  // The answer that stays is for this prompt, so the manifest stays older than it, or is made so when another prompt was written meanwhile.
  const time = !keep ? null : there !== "beside-it" ? justBefore(path.join(dir, RESULT_FILE)) : timeOf(path.join(dir, MANIFEST_FILE));
  fs.mkdirSync(dir, { recursive: true });
  // The manifest is written before the prompt: when dp is stopped in between, nothing of another prompt may stand beside it.
  const before = readManifestAt(dir);
  const same = before?.hash === hash && before.tag === manifest.tag;
  for (const name of HANDOFF_FILES) {
    const old = !files.has(name) || (!same && (name === "prompt.md" || name === CALL_FILE));
    if (old && !(keep && name === RESULT_FILE)) fs.rmSync(path.join(dir, name), { force: true });
  }
  for (const [name, text] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) atomicWrite(path.join(dir, name), text, HANDOFF_FILE_MODE);
  if (time) fs.utimesSync(path.join(dir, MANIFEST_FILE), time, time);
  return manifest;
}

/** When a file was written last, or null. */
function timeOf(file: string): Date | null {
  try {
    return fs.statSync(file).mtime;
  } catch {
    return null;
  }
}

/** A moment before a file was written last, or null. */
function justBefore(file: string): Date | null {
  const at = timeOf(file);
  return at && new Date(at.getTime() - 2); // the time is rounded to a millisecond
}

/** The hash of an answer's text; one that a person copied out of the file has the same. */
const resultHash = (raw: string): string => createHash("sha256").update(raw.trim(), "utf-8").digest("hex");

/**
 * What `result.json` in the folder is to the prompt `now` that is about to be written there:
 * - "names-it": its tag is this prompt's, whatever prompt the folder held last;
 * - "beside-it": the folder was written for this same prompt before, and nobody has read it;
 * - "unread": the same for another prompt. Half written, or no JSON at all, counts too: the agent may be writing it now. So does one that dp
 *   refused only because it names another prompt: it is still the answer to that one, also when the prompt that lay beside it is gone;
 * - "free": nothing that is missed: none is there, dp read it (`noteTaken`, `noteRefused`) or cannot read it, or nothing says that it answers a prompt of dp's.
 * In BMO's own folder (`projectDir`) the first two need a prompt there that this computer wrote. Without one the person is asked:
 * - "unsealed": the answer is to this very prompt, by its tag or by the prompt it lies beside;
 * - "unread": any other.
 */
function answerThere(dir: string, now: Pick<HandoffManifest, "hash" | "tag">, projectDir?: string): "names-it" | "beside-it" | "unsealed" | "unread" | "free" {
  let there: HandoffResult | null;
  try {
    there = readHandoffResultAt(dir);
  } catch {
    return "free";
  }
  if (!there) return "free";
  const { raw, manifest } = there;
  const names = tagIn(raw);
  const same = manifest?.hash === now.hash && manifest.tag === now.tag;
  const refused = manifest?.refused === resultHash(raw);
  const ours = projectDir === undefined || writtenHere(projectDir, manifest);
  if (names !== null && names === now.tag) return same && refused ? "free" : ours ? "names-it" : "unsealed";
  if (!manifest) return names === null ? "free" : "unread";
  if (manifest.taken === resultHash(raw)) return "free";
  if (refused) return names !== null && names !== manifest.tag ? "unread" : "free";
  if (!same) return "unread";
  return ours ? "beside-it" : names === null ? "unsealed" : "unread";
}

/** What a person is told before that answer goes. Everyone in the project uses the folder, so it says neither whose it is nor what it is about. */
export const UNREAD_ANSWER = `An agent's answer still lies in BMO's hand-off folder (${BMO_HANDOFF_FOLDER}/), which everyone in the project uses, and writing this prompt deletes it. If it is still wanted, read it first, where it was asked for.`;
/** Why dp asks about an answer to the very prompt that is about to be written. */
const UNSEALED = "but dp cannot tell that your own agent wrote it: the folder held another prompt meanwhile, the project was moved, or somebody else put it there";
export const UNSEALED_ANSWER = `An answer to this same prompt lies in BMO's hand-off folder (${BMO_HANDOFF_FOLDER}/), ${UNSEALED}. You can keep it and read it. Writing over it deletes it.`;
/** The same where the answer is read without a question: in the terminal. */
export const UNSEALED_READ = `This is an answer to this same prompt, ${UNSEALED}. Trust it only as far as you trust where it came from.`;

/**
 * Whether BMO's handoff folder holds an answer that nobody has read, which writing this prompt (with this tag) would delete: null for none,
 * "same" for one to this very prompt, which can be kept and read (`keepResult`), "other" for any other.
 */
export function unreadAnswer(projectDir: string, built: BuiltPrompt, tag?: string): "same" | "other" | null {
  const dir = openBmoHandoffDir(projectDir, false);
  const there = dir && answerThere(dir, { hash: promptHash(built.system, built.user), ...(tag === undefined ? {} : { tag }) }, projectDir);
  return there === "unsealed" ? "same" : there === "unread" ? "other" : null;
}

/** Note that dp could not use this answer: it stays for the person to look at or to correct, and goes when a prompt is written. */
export const noteRefused = (dir: string, raw: string): void => note(dir, "refused", raw);

/** The same of the answer in BMO's folder when dp does not read it any more, because a file of its prompt was closed. */
export function noteGivenUp(projectDir: string): void {
  const dir = openBmoHandoffDir(projectDir, false);
  const there = dir && readHandoffResultAt(dir);
  if (there) noteRefused(dir, there.raw);
}

/** Note that dp read this answer and used it, for a prompt of no conversation: it stays, to be read again, and goes when a prompt is written. */
export const noteTaken = (dir: string, raw: string): void => note(dir, "taken", raw);

function note(dir: string, as: "refused" | "taken", raw: string): void {
  const manifest = readManifestAt(dir);
  if (!manifest) return;
  const file = path.join(dir, MANIFEST_FILE);
  // When the prompt was written stays, because the Test goes by it.
  const time = timeOf(file);
  atomicWrite(file, stableJson({ ...manifest, [as]: resultHash(raw) }), HANDOFF_FILE_MODE);
  if (time) fs.utimesSync(file, time, time);
}

/** The manifest of the handoff folder, or null when there is none (or it is not one dp wrote, or the folder is not a plain one). */
export function readManifest(projectDir: string): HandoffManifest | null {
  try {
    const dir = openHandoffDir(projectDir, false);
    return dir === null ? null : readManifestAt(dir);
  } catch {
    return null;
  }
}

/** The same of BMO's own handoff folder. */
export function readBmoManifest(projectDir: string): HandoffManifest | null {
  try {
    const dir = openBmoHandoffDir(projectDir, false);
    return dir === null ? null : readManifestAt(dir);
  } catch {
    return null;
  }
}

/** `readManifest` of the folder `dir`. */
export function readManifestAt(dir: string): HandoffManifest | null {
  try {
    if (!fs.lstatSync(path.join(dir, MANIFEST_FILE)).isFile()) return null; // a link or a folder is not one dp wrote
    const v: unknown = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_FILE), "utf-8"));
    if (!isObj(v) || typeof v.task !== "string" || !(TASK_IDS as string[]).includes(v.task) || typeof v.hash !== "string" || typeof v.promptVersion !== "string") return null;
    if (v.output !== "import-file" && v.output !== "text" && v.output !== "decision") return null;
    // `template` is optional: a handoff written before Wave 1 has none and is still read.
    return {
      task: v.task as TaskId,
      promptVersion: v.promptVersion,
      ...(typeof v.template === "string" ? { template: v.template } : {}),
      output: v.output,
      hash: v.hash,
      ...(typeof v.tag === "string" ? { tag: v.tag } : {}),
      ...(typeof v.conversation === "string" ? { conversation: v.conversation } : {}),
      ...(typeof v.refused === "string" ? { refused: v.refused } : {}),
      ...(typeof v.taken === "string" ? { taken: v.taken } : {}),
      ...(typeof v.seal === "string" ? { seal: v.seal } : {}),
      files: Array.isArray(v.files) ? v.files.filter((f): f is string => typeof f === "string") : [],
    };
  } catch {
    return null;
  }
}

export interface HandoffResult {
  /** The text of `result.json`, to be checked by the task's `validate`. */
  raw: string;
  /** What the folder was written for (null: no manifest; the caller must know the task). */
  manifest: HandoffManifest | null;
}

/** `result.json` of the handoff folder, or null when there is none yet. Throws `BmoError` for a link, a folder, a file that is too large, or a handoff folder that is not a plain one. */
export function readHandoffResult(projectDir: string): HandoffResult | null {
  const dir = openHandoffDir(projectDir, false);
  return dir === null ? null : readHandoffResultAt(dir);
}

/** `readHandoffResult` of the folder `dir`. */
export function readHandoffResultAt(dir: string): HandoffResult | null {
  const file = path.join(dir, RESULT_FILE);
  let st: fs.Stats;
  try {
    st = fs.lstatSync(file);
  } catch {
    return null;
  }
  if (!st.isFile()) throw new BmoError("refused", "result.json must be a plain file (not a link or a folder).");
  if (st.size > MAX_ANSWER_BYTES) throw new BmoError("too-large", `result.json is ${st.size} bytes; at most ${MAX_ANSWER_BYTES} are read.`);
  const raw = fs.readFileSync(file, "utf-8");
  if (Buffer.byteLength(raw, "utf-8") > MAX_ANSWER_BYTES) throw new BmoError("too-large", `result.json is over ${MAX_ANSWER_BYTES} bytes.`);
  return { raw, manifest: readManifestAt(dir) };
}

/**
 * The handoff as a `Backend`: it calls nothing. `run` answers with `result.json` when the folder was written
 * for exactly this prompt (same hash), so `runTask` checks it like any other answer.
 */
export function handoffBackend(projectDir: string): Backend {
  const at = handoffBackendAt(handoffDir(projectDir));
  return {
    id: at.id,
    async run(req) {
      openHandoffDir(projectDir, false); // throws when it is not a plain folder
      return at.run(req);
    },
  };
}

/** `handoffBackend` over the folder `dir`; `folder`: how the messages name it. */
export function handoffBackendAt(dir: string, folder: string = HANDOFF_FOLDER): Backend {
  return {
    id: "handoff",
    run(req) {
      const r = readHandoffResultAt(dir);
      if (!r) return Promise.reject(new BmoError("off", `There is no result yet. Give ${folder}/prompt.md to your coding agent and let it write ${folder}/${RESULT_FILE}.`));
      if (!r.manifest || r.manifest.hash !== promptHash(req.system, req.user)) {
        return Promise.reject(new BmoError("refused", "result.json was written for another prompt (the folder was rewritten, or the inputs changed). Write the handoff again and run the new prompt."));
      }
      if (r.manifest.promptVersion !== PROMPT_VERSION) return Promise.reject(new BmoError("refused", `The handoff was written by prompt ${r.manifest.promptVersion}; this dp uses ${PROMPT_VERSION}.`));
      return Promise.resolve({ text: r.raw });
    },
  };
}

/**
 * A reply a person pasted, as a `Backend` over the handoff folder `dir`: it calls nothing. `run` answers with `text` only
 * when the folder's manifest was written for exactly this prompt (same hash) by this prompt version, as `handoffBackendAt`
 * does for `result.json`; the text is capped at MAX_ANSWER_BYTES.
 */
export function pastedBackendAt(dir: string, text: string): Backend {
  return {
    id: "handoff",
    run(req) {
      if (Buffer.byteLength(text, "utf-8") > MAX_ANSWER_BYTES) return Promise.reject(new BmoError("too-large", `The reply is over ${MAX_ANSWER_BYTES} bytes.`));
      const m = readManifestAt(dir);
      if (!m || m.hash !== promptHash(req.system, req.user)) {
        return Promise.reject(new BmoError("refused", "The reply was written for another prompt (the folder was rewritten, or the inputs changed). Write the handoff again and run the new prompt."));
      }
      if (m.promptVersion !== PROMPT_VERSION) return Promise.reject(new BmoError("refused", `The handoff was written by prompt ${m.promptVersion}; this dp uses ${PROMPT_VERSION}.`));
      return Promise.resolve({ text });
    },
  };
}

/**
 * Test BMO's handoff route (Wave 25a, `POST /api/bmo/test`), calling nothing: the folders from `architecture/` down to BMO's
 * handoff folder are plain (made when missing, as the first handoff makes them), a file can be written there and removed (a
 * probe whose name is none of HANDOFF_FILES), and a `result.json` there belongs to the folder's prompt: the folder holds a
 * manifest dp wrote, by this prompt version, and the result is not older than it (writing a prompt removes an older result,
 * so an older one was put there from elsewhere). Which task's prompt it answers is checked when it is read back.
 */
export function testHandoffRoute(projectDir: string): { result: "works" | "refused" | "unreachable"; reason: string } {
  let dir: string;
  try {
    dir = openBmoHandoffDir(projectDir, true)!;
  } catch (e) {
    if (e instanceof BmoError) return { result: "refused", reason: e.message };
    return { result: "unreachable", reason: `dp cannot make ${BMO_HANDOFF_FOLDER}/: ${(e as Error).message}` };
  }
  const probe = path.join(dir, `.dp-probe-${process.pid}-${Date.now()}.tmp`);
  let wrote = false;
  try {
    fs.writeFileSync(probe, "dp\n", { flag: "wx", mode: 0o600 });
    wrote = true;
  } catch (e) {
    return { result: "unreachable", reason: `dp cannot write in ${BMO_HANDOFF_FOLDER}/: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}` };
  } finally {
    // Only the probe this call wrote is removed (a file of that name already there is left as it is).
    if (wrote) fs.rmSync(probe, { force: true });
  }
  const manifest = readManifestAt(dir);
  let result: HandoffResult | null;
  try {
    result = readHandoffResultAt(dir);
  } catch (e) {
    return { result: "refused", reason: e instanceof BmoError ? e.message : "result.json could not be read." };
  }
  if (!manifest) {
    if (result) return { result: "refused", reason: "The answer in result.json was written for another prompt: the folder holds no prompt dp wrote. Write the handoff again." };
    return { result: "works", reason: `dp can write ${BMO_HANDOFF_FOLDER}/; no prompt has been written there yet.` };
  }
  if (manifest.promptVersion !== PROMPT_VERSION)
    return { result: "refused", reason: `The prompt in the folder was written by prompt ${manifest.promptVersion}; this dp uses ${PROMPT_VERSION}. Write the handoff again.` };
  if (!result) return { result: "works", reason: `dp can write ${BMO_HANDOFF_FOLDER}/; the prompt there waits for an answer in ${RESULT_FILE}.` };
  let older: boolean;
  try {
    older = fs.statSync(path.join(dir, RESULT_FILE)).mtimeMs < fs.statSync(path.join(dir, MANIFEST_FILE)).mtimeMs;
  } catch (e) {
    // A file removed or replaced while the test looks: a plain answer, never an error of the route.
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { result: "refused", reason: `The files in ${BMO_HANDOFF_FOLDER}/ changed while dp looked at them. Try again.` };
    return { result: "unreachable", reason: `dp cannot read the files in ${BMO_HANDOFF_FOLDER}/: ${code ?? (e as Error).message}` };
  }
  if (older) return { result: "refused", reason: "The answer in result.json was written for another prompt: it is older than the prompt in the folder. Give the new prompt to your agent." };
  if (manifest.refused !== undefined && resultHash(result.raw) === manifest.refused)
    return { result: "refused", reason: `dp read the answer in ${RESULT_FILE} and could not use it. Ask your agent to correct it, or write the prompt again.` };
  return { result: "works", reason: `${RESULT_FILE} is there for the prompt in ${BMO_HANDOFF_FOLDER}/; read it back from BMO to check it.` };
}
