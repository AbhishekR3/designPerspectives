/**
 * The code folders outside a hub that a person confirmed on this computer (HUB-04): `code-folders-accepted.json` next to dp's key file.
 *
 *   {"version": 1, "accepted": {"<real path of the hub>": {"<project ID>": {"folder": "<real path>", "named": "<path>", "at": "<ISO time>"}}}}
 *
 * `hub.json` names the code folder of a project, and `hub.json` can come with a clone. Without this record a clone could make dp show,
 * and write to, any folder of the computer it runs on. So a folder outside the hub counts only while the record holds the same real
 * path for that hub and that project, and the same path that `hub.json` names (`named`): a hub.json that names another one since gets
 * nothing asked of the disk, so it cannot find out what is on this computer. Written when a person with `hub.admin` chooses the folder in a browser on this computer, and by
 * `dp serve <hub> --hub --accept-code-folders`; an entry goes when the project gets another code folder or leaves the hub.
 */

import fs from "node:fs";
import path from "node:path";
import { readEntries, recordFile, writeEntries, type AcceptRecord, type EntryForm } from "./acceptRecord.js";
import { isObj } from "./util.js";

const RECORD: AcceptRecord = { file: "code-folders-accepted.json", again: "confirm the code folders of your hubs again", showPath: false };

/** A folder that was confirmed. */
export interface ConfirmedFolder {
  /** Its real path. */
  folder: string;
  /** The path that hub.json named then (`namedFolder`). */
  named: string;
}
/** The folders of one hub, by project ID. A Map: an ID in the file can be any text. */
type OfHub = ReadonlyMap<string, ConfirmedFolder & { at: string }>;

const isPath = (v: unknown): v is string => typeof v === "string" && path.isAbsolute(v);

const FORM: EntryForm<OfHub> = {
  read: (v) => {
    if (!isObj(v)) return null;
    const out = new Map<string, ConfirmedFolder & { at: string }>();
    for (const [id, e] of Object.entries(v)) {
      if (!isObj(e) || !isPath(e.folder) || !isPath(e.named) || typeof e.at !== "string" || Object.keys(e).length !== 3) return null;
      out.set(id, { folder: e.folder, named: e.named, at: e.at });
    }
    return out;
  },
  write: (of) => Object.fromEntries([...of].sort(([a], [b]) => (a < b ? -1 : 1))),
};

/** What stands for a hub in the record: its folder as the disk writes it, so that no other name or letter case of it is another hub. */
const hubKey = (hubDir: string): string => fs.realpathSync.native(hubDir);

/** The path that `codeRoot` of a hub.json means, the same under whatever name the hub was opened. */
export const namedFolder = (hubDir: string, codeRoot: string): string => path.resolve(hubKey(hubDir), codeRoot);

/** The folders confirmed for the hub in `hubDir`, by project ID. A ModelError when the record cannot be used. */
export const confirmedFolders = (hubDir: string): ReadonlyMap<string, ConfirmedFolder> => readEntries(RECORD, recordFile(RECORD), FORM)[hubKey(hubDir)] ?? new Map();

/** The real path that was confirmed for one project of the hub, or null. */
export const confirmedFolder = (hubDir: string, id: string): string | null => confirmedFolders(hubDir).get(id)?.folder ?? null;

/** Record a folder for a project, or take its entry out (null). A ModelError when the record cannot be used: nothing is changed then. */
export function confirmFolder(hubDir: string, id: string, folder: ConfirmedFolder | null, now: () => Date = () => new Date()): void {
  const file = recordFile(RECORD);
  const all = readEntries(RECORD, file, FORM);
  const hub = hubKey(hubDir);
  const mine = new Map(all[hub] ?? []);
  const was = mine.get(id);
  if (folder === null ? !mine.delete(id) : was?.folder === folder.folder && was.named === folder.named) return; // as it is already
  if (folder !== null) mine.set(id, { folder: folder.folder, named: folder.named, at: now().toISOString() });
  const { [hub]: _was, ...others } = all;
  writeEntries(RECORD, file, FORM, mine.size ? { ...others, [hub]: mine } : others);
}

/** Take a project's entry out. Never throws: a record that cannot be used confirms nothing either. */
export function forgetFolder(hubDir: string, id: string): void {
  try {
    confirmFolder(hubDir, id, null);
  } catch {
    // nothing is confirmed then
  }
}
