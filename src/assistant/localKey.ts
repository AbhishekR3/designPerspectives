/**
 * The random key of this computer that seals what BMO's answers and dp's searches leave on disk (COD-08, COD-17, COD-19):
 * `bmo-conversations.key`, next to dp's key file (`keyDir()`), outside every project, mode 0600. The stored conversations
 * (`conversations.ts`), the answers kept for the cards of the guided import (`interviewBmo.ts`) and the word index
 * (`retrieval/store.ts`) use it, each with a purpose text of its own, so a seal of the one never fits the other.
 *
 * A sealed file starts with `{"seal":"<64 hex>",`: an HMAC over the purpose and the exact bytes behind it. A file that came with a
 * cloned or copied folder fails it, so neither a planted answer nor a planted index reaches the page or a prompt.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createExclusive } from "../core/util.js";

/** The key's file, next to dp's key file. */
export const CONVERSATION_KEY_FILE = "bmo-conversations.key";

/** Why nothing can be stored or read here, in words that name no path outside the project. */
export class StoreProblem extends Error {}

/** The end of each message: what is not stored now, and what is not shown any more once a damaged key is removed. */
export interface KeyWords {
  not: string;
  gone: string;
}

export const isMissing = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === "ENOENT";
export const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";

const KEY_BYTES = 32;
const KEY_NAME = `${CONVERSATION_KEY_FILE} (next to dP's key file)`;

/** Reads at most `max` bytes of a plain file through one handle, never through a link; null when there is no such file. `check`: refuses it by its facts. */
export function readPlain(file: string, max: number, check?: (st: fs.Stats) => void): Buffer | "link" | "not a file" | "too large" | null {
  let fd: number;
  try {
    // O_NONBLOCK: a pipe planted under the name does not hold the server.
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch (e) {
    if (isMissing(e)) return null;
    if (codeOf(e) === "ELOOP") return "link";
    throw e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return "not a file";
    check?.(st);
    if (st.size > max) return "too large";
    const buf = Buffer.alloc(st.size + 1);
    let n = 0;
    for (let got = -1; n < buf.length && got !== 0; n += got) got = fs.readSync(fd, buf, n, buf.length - n, null);
    return n > st.size ? "too large" : buf.subarray(0, n); // it grew while it was read
  } finally {
    fs.closeSync(fd);
  }
}

/** The key, or null when there is none yet. StoreProblem when the file cannot be used: it is then never written over. */
export function readKey(dir: string, words: KeyWords): Buffer | null {
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
  let got: ReturnType<typeof readPlain>;
  try {
    got = readPlain(path.join(dir, CONVERSATION_KEY_FILE), 1024, (st) => {
      if (st.mode & 0o077) throw new StoreProblem(`${KEY_NAME} can be read or written by other accounts, so dP does not use it and ${words.not}. Run \`chmod 600\` on it.`);
      if (typeof uid === "number" && st.uid !== uid) throw new StoreProblem(`${KEY_NAME} belongs to another account, so dP does not use it and ${words.not}.`);
    });
  } catch (e) {
    if (e instanceof StoreProblem) throw e;
    throw new StoreProblem(`dP cannot read ${KEY_NAME}: ${codeOf(e)}. ${words.not}.`);
  }
  if (got === null) return null;
  if (got === "link" || got === "not a file") throw new StoreProblem(`${KEY_NAME} is not a plain file that dP made, so ${words.not}.`);
  const text = got === "too large" ? "" : got.toString("utf-8").replace(/\r?\n$/, "");
  const key = Buffer.from(text, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== text) throw new StoreProblem(`${KEY_NAME} is damaged, so ${words.not}. Remove it to start again (${words.gone}).`);
  return key;
}

/** The key, made now when there is none. */
export function keyForWriting(dir: string, words: KeyWords): Buffer {
  const have = readKey(dir, words);
  if (have) return have;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700); // this one folder only, never its parents
    createExclusive(path.join(dir, CONVERSATION_KEY_FILE), crypto.randomBytes(KEY_BYTES).toString("base64") + "\n", 0o600);
  } catch (e) {
    if (codeOf(e) !== "EEXIST") throw new StoreProblem(`dP cannot create ${KEY_NAME}: ${codeOf(e)}. ${words.not}.`);
  }
  const made = readKey(dir, words); // another dp's, when it was first
  if (!made) throw new StoreProblem(`dP cannot create ${KEY_NAME}. ${words.not}.`);
  return made;
}

/** The start of a sealed file, up to the bytes the seal covers. */
const HEAD_RE = /^\{"seal":"([0-9a-f]{64})",$/;
const HEAD_BYTES = '{"seal":"",'.length + 64;

/** `purpose`: what the bytes are for and, where it has to be fixed, whose. No two uses have the same. */
const sealOf = (key: Buffer, purpose: string, rest: Buffer): Buffer => crypto.createHmac("sha256", key).update(purpose, "utf-8").update(rest).digest();

/** A sealed file: `json` is the text of a JSON object with at least one field. */
export function sealed(key: Buffer, purpose: string, json: string): Buffer {
  const rest = Buffer.from(json.slice(1), "utf-8");
  return Buffer.concat([Buffer.from(`{"seal":"${sealOf(key, purpose, rest).toString("hex")}",`, "utf-8"), rest]);
}

/** Whether the seal of a file is this computer's, for this purpose and these bytes. */
export function isSealed(key: Buffer, purpose: string, bytes: Buffer): boolean {
  const seal = HEAD_RE.exec(bytes.subarray(0, HEAD_BYTES).toString("latin1"))?.[1];
  return seal !== undefined && crypto.timingSafeEqual(Buffer.from(seal, "hex"), sealOf(key, purpose, bytes.subarray(HEAD_BYTES)));
}
