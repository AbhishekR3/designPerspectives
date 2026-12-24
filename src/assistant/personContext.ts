/**
 * The block of a prompt with what a person wrote in general, and the files they pointed to (Wave 15b). It takes texts and files and
 * knows nothing of the interview, so another task can use it.
 *
 * In this order: the texts; the one file of a person's computer they picked for this run; the files of the code folder, each once,
 * read through the file gate and numbered as every excerpt. A file goes in whole or not at all, and what does not go in is named with
 * the reason. A closed file is called closed before anything else is looked at, so the answer never says whether it is there. A file
 * on a person's computer is named by its file name only, picked or not: its path can hold the name of an account or a customer.
 */

import { ONE_LINE_BAD } from "../core/util.js";
import { LOCAL_FILE_KEY, type LeftOut, type PackItem } from "./contextPack.js";
import { localFileName, plainText, type PickedFile } from "./packAttachments.js";
import { jsonText } from "./prompts.js";
import type { FileSelector } from "./redact.js";

export interface PersonContextInput {
  contexts: readonly { head: string; text: string }[];
  /** Paths in the code folder, each read through `gate`. */
  files: readonly string[];
  /** Files on a person's computer: named as left out, by name only, unless one was picked for this run. */
  local: readonly { path: string; name: string }[];
  gate: FileSelector;
  /** The files the digest holds whole: they are not read again. */
  inDigest: ReadonlySet<string>;
  /** The one file of a person's computer they picked for this run, with its text already masked. */
  picked?: PickedFile & { text: string };
}

/** The most bytes of one file, and of all files together. */
export const CONTEXT_FILE_MAX = 100_000;
export const CONTEXT_FILES_MAX = 200_000;

/** Why a file is left out (`LeftOut.reason`). One that is closed says by what rule instead. */
export const CONTEXT_REASONS = {
  large: "budget: it is larger than 100,000 bytes, so it is left out whole",
  full: "budget: the files people named may have 200,000 bytes together",
  text: "not opened: it is not plain text",
  gone: "not opened: it is not there any more",
  name: "not opened: its name holds a character that cannot be shown",
  unchecked: "left out on purpose: it could not be checked for secrets",
  local: "not opened: it is on a person's computer",
} as const;

const BLOCK = "person-context" as const;
const bytesOf = (s: string): number => Buffer.byteLength(s, "utf-8");
/** The key of a file of the code folder, on its item and on the line that says it is left out. */
export const contextFileKey = (path: string): string => `file:${path}`;

export function personContext(i: PersonContextInput): { items: PackItem[]; leftOut: LeftOut[] } {
  const items: PackItem[] = [];
  const leftOut: LeftOut[] = [];

  i.contexts.forEach((c, n) => {
    // Behind a mark on every line, so no line of it can pass for the title of a file below.
    const text = c.text
      .split(/\r\n?|[\n\u0085\u2028\u2029]/)
      .map((l) => `> ${l}`)
      .join("\n");
    items.push({ key: `context:${n + 1}`, what: `the text under ${jsonText(c.head)}`, text: `${c.head}\n${text}`, kind: "plain" });
  });

  const { picked } = i;
  for (const f of i.local) {
    const name = localFileName(f.path);
    const what = `the file ${jsonText(name)}`;
    if (picked?.path !== f.path) leftOut.push({ what, reason: CONTEXT_REASONS.local, block: BLOCK, key: `${LOCAL_FILE_KEY}${name}` });
    else if (picked.key === null) leftOut.push({ what, reason: CONTEXT_REASONS.unchecked, block: BLOCK });
    else {
      const lines = picked.text.split("\n");
      const title = `### File ${jsonText(name)} on the person's computer (read for this run because the person picked it; ${counted(lines.length, picked.redactions)})`;
      items.push({ key: picked.key, what, text: excerpt(title, lines), kind: "attachment", title: name, premasked: picked.redactions });
    }
  }

  let used = 0;
  for (const path of new Set(i.files)) {
    if (i.inDigest.has(path)) continue;
    const odd = ONE_LINE_BAD.test(path);
    const no = (reason: string): void => void leftOut.push({ what: `the file ${odd ? jsonText(path) : path}`, reason, block: BLOCK, key: contextFileKey(path) });
    const closed = i.gate.closedBy(path);
    if (closed) {
      no(`not opened: ${closed}`);
      continue;
    }
    if (odd) {
      no(CONTEXT_REASONS.name);
      continue;
    }
    const r = i.gate.read(path);
    if ("refused" in r) {
      no(
        /not a readable file/.test(r.refused)
          ? CONTEXT_REASONS.gone
          : /binary/.test(r.refused)
            ? CONTEXT_REASONS.text
            : /redaction/.test(r.refused)
              ? CONTEXT_REASONS.unchecked
              : `not opened: ${r.refused}`,
      );
      continue;
    }
    const bytes = bytesOf(r.text);
    // What is not UTF-8 is read as this character. Text that holds it all the same is no loss here.
    if (r.text.includes("\uFFFD")) no(CONTEXT_REASONS.text);
    else if (bytes > CONTEXT_FILE_MAX) no(CONTEXT_REASONS.large);
    else if (used + bytes > CONTEXT_FILES_MAX) no(CONTEXT_REASONS.full);
    else {
      used += bytes;
      const lines = plainText(r.text).split("\n");
      items.push({
        key: contextFileKey(path),
        what: `the file ${path}`,
        text: excerpt(`### ${path} (${counted(lines.length, r.redactions)})`, lines),
        kind: "file",
        path,
        sent: { path, bytes: bytesOf(lines.join("\n")), lines: lines.length, redactions: r.redactions },
      });
    }
  }
  return { items, leftOut };
}

const counted = (lines: number, hidden: number): string => `${lines} ${lines === 1 ? "line" : "lines"}${hidden ? `; ${hidden} ${hidden === 1 ? "value" : "values"} hidden` : ""}`;
const excerpt = (title: string, lines: readonly string[]): string => `${title}\n\`\`\`\n${lines.map((l, n) => `${n + 1}: ${l}`).join("\n")}\n\`\`\``;
