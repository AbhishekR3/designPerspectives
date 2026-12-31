/**
 * The code folder of a project in a hub (HUB-04): `"codeRoot"` in `hub.json`, relative to the hub or absolute. Left out, the code is in
 * the project's own folder. This module says which folder that is, whether dp may use it, and what a person may choose. No server
 * imports: the hub (server/hub.ts), `dp check --hub` and every command on a project of a hub ask it.
 *
 * dp shows the files of a code folder to everyone who may open the project, and writes to it when a draft with planned code is applied.
 * So a folder is refused when it is, holds or is in something that must not be read or written that way (`codeFolderProblem`): the hub,
 * its catalog and its reference notes, another project, dp's key, a hidden folder, the home folder, a whole disk. Folders are compared by
 * their real paths, and by what the disk says they are (device and inode, up to the top): a second name of a folder is that folder.
 *
 * A folder outside the hub counts only when a person confirmed it on this computer (codeFolderRecord.ts), for the path that `hub.json`
 * names, and the disk is not asked about another path. It can be chosen only on this computer: a request from another one is refused by
 * the path as it is written, before the disk is touched, in the same words whether the folder is there or not (`OnlyInsideHub`). When the
 * path leads to another folder than it says, the person is told which one, and has to say that one (`LeadsTo`).
 *
 * A folder that cannot be used never stops the hub, and is never replaced by another one: the project has no code then, and says why.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { confirmedFolders, confirmFolder, namedFolder, type ConfirmedFolder } from "./codeFolderRecord.js";
import { inPrivateFolder, readableAsCode } from "./codeFiles.js";
import { keyDir } from "./credentials.js";
import { ModelError } from "./modelEdits.js";
import { ARCH_DIR, PACKAGE_ROOT } from "./project.js";
import { insideFolder, nameInside } from "./projectRemoval.js";
import { hubReferencePath } from "./reference.js";
import { ONLY_INSIDE_HUB } from "../shared/codeFolderWords.js";
import { caseInsensitiveDisk, isHidden, ONE_LINE_BAD, realLoose } from "./util.js";

/** What this module knows of a hub: its folder, its users file, and the projects and the catalog as `hub.json` lists them. */
export interface HubPlaces {
  dir: string;
  usersFile: string;
  file: { readonly projects: readonly CodeProject[]; readonly catalog: string | null };
  /** What the disk said already (`lookOnce`). Without it, each question asks the disk anew. */
  look?: Look;
}

export interface CodeProject {
  id: string;
  /** The project's folder, relative to the hub or absolute. */
  path: string;
  name?: string;
  /** The code folder, written the same way; left out: the project's own folder. */
  codeRoot?: string;
}

/** Why dp uses no code folder for a project. */
export interface CodeProblem {
  /** For people who run the hub. It can name a folder of this computer and other projects. */
  text: string;
  /** For everyone who may open the project: neither of those. */
  plain: string;
  /** Only that nobody confirmed the folder here: the folder, as `hub.json` names it (absolute). */
  toConfirm?: string;
}

/** A problem as a sentence that names the folder, for a place that does not show the folder beside it. For people who run the hub. */
export const problemSaid = (p: CodeProblem): string => (p.toConfirm === undefined ? p.text : `Nobody has confirmed the folder ${p.toConfirm} on the computer that runs dP.`);

/** The code folder of a project: its own folder, another one (a real path), or none. */
export type CodeAnswer = { kind: "own" } | { kind: "folder"; real: string } | { kind: "off"; problem: CodeProblem };

export const NOT_CONFIRMED = "Nobody has confirmed this folder on the computer that runs dP.";
/** What a person without `hub.admin` gets for every problem on the home page. */
export const CODE_OFF_FOR_OTHERS = "The code folder of this project cannot be used. Someone who runs the hub can fix it in the project's settings.";

/** A request that dp cannot tell from one of another computer asked for a folder outside the hub. The message says nothing about the folder. */
export class OnlyInsideHub extends Error {
  constructor() {
    super(ONLY_INSIDE_HUB);
  }
}

/** The path of a folder outside the hub leads to another one, `folder`: refused until the caller says that this one is meant (`leadsTo`). */
export class LeadsTo extends Error {
  constructor(readonly folder: string) {
    super(`This path leads to another folder: ${folder}. dP would show the files there, and write to them when a draft is applied.`);
  }
}

/** Another project reads the code folder that was asked for, or a part of it: refused until the caller says that this is meant (`shared`). */
export class SharedCode extends Error {
  constructor(readonly names: readonly string[]) {
    const [one, more] = [names.length === 1, names.map((n) => `"${n}"`).join(", ")];
    super(
      `The ${one ? "project" : "projects"} ${more} ${one ? "uses" : "use"} this code folder too, or a part of it. People who can open one of these projects read the same code, and people who apply drafts in one of them write to it.`,
    );
  }
}

// ------------------------------------------------------------------ comparing folders

const idOf = (p: string): string | null => {
  try {
    const s = fs.statSync(p, { bigint: true });
    return `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
};

/** A folder as it is compared with others. */
class Spot {
  /** `real` as it is compared by name: in one letter case on a disk that ignores it (`ci`), with a slash at the end. */
  readonly key: string;
  /** Each name in `real`, and the same in `key`. */
  private readonly parts: readonly { name: string; key: string }[];
  /** The names in it (as in a `key`), once they were asked for; null: it cannot be read. */
  private entries: ReadonlySet<string> | null | undefined;

  constructor(
    readonly real: string,
    /** What the disk says it and each folder above it is, nearest first; null: not there. */
    readonly ids: readonly (string | null)[],
    private readonly ci: boolean,
  ) {
    const end = real.endsWith(path.sep) ? real : `${real}${path.sep}`;
    this.key = ci ? end.toLowerCase() : end;
    this.parts = real.split(path.sep).map((name) => ({ name, key: ci ? name.toLowerCase() : name }));
  }

  /** Whether this is `inner` or holds it, under whatever names. */
  holds(inner: Spot): boolean {
    if (inner.key.startsWith(this.key)) return true;
    const [id, own] = [this.ids[0], inner.ids[0]];
    if (!id) return false;
    if (inner.ids.includes(id)) return true;
    // A disk with a second name (macOS has every folder of a person also under /System/Volumes/Data): the end of the inner path leads
    // to the inner folder from there too. Not through a link in it: what a link leads to is not in the folder.
    if (!own) return false;
    return inner.parts.some(({ name, key }, i) => {
      if (!name || !this.mayHold(key)) return false;
      const there = path.join(this.real, ...inner.parts.slice(i).map((p) => p.name));
      return idOf(there) === own && insideFolder(this.real, realLoose(there), this.ci);
    });
  }

  overlaps(other: Spot): boolean {
    return this.holds(other) || other.holds(this);
  }

  /** False when nothing in it has this name. Its names are read once, so comparing it with many folders asks the disk once. */
  private mayHold(key: string): boolean {
    if (this.entries === undefined) {
      try {
        this.entries = new Set(fs.readdirSync(this.real).map((n) => (this.ci ? n.toLowerCase() : n)));
      } catch {
        this.entries = null;
      }
    }
    return this.entries === null || this.entries.has(key);
  }
}

/** One look at the folders of a hub: what the disk and the record of this computer say is asked once. */
class Look {
  readonly ci: boolean;
  private readonly ids = new Map<string, string | null>();
  private readonly spots = new Map<string, Spot>();
  private record: ReadonlyMap<string, ConfirmedFolder> | undefined;

  constructor(private readonly hubDir: string) {
    this.ci = caseInsensitiveDisk(hubDir);
  }

  /** A folder to judge, as it is now. */
  now(p: string, id: (p: string) => string | null = idOf): Spot {
    const real = realLoose(p);
    const ids: (string | null)[] = [];
    for (let at = real; ; at = path.dirname(at)) {
      ids.push(id(at));
      if (at === path.dirname(at)) return new Spot(real, ids, this.ci);
    }
  }

  /** A folder that others are compared with; `p`: absolute, or as `hub.json` writes it. */
  at(p: string): Spot {
    const known = this.spots.get(p);
    if (known) return known;
    const spot = this.now(path.resolve(this.hubDir, p), (q) => {
      const had = this.ids.get(q);
      if (had !== undefined) return had;
      const id = idOf(q);
      this.ids.set(q, id);
      return id;
    });
    this.spots.set(p, spot);
    return spot;
  }

  /** What was confirmed on this computer, by project ID. A ModelError when the record cannot be used. */
  confirmed(): ReadonlyMap<string, ConfirmedFolder> {
    return (this.record ??= confirmedFolders(this.hubDir));
  }
}

type Looking = HubPlaces & { look: Look };

/** `hub` for many questions in a row: what its folders are compared with is asked of the disk once. Not to be kept for longer than that may count. */
export const lookOnce = (hub: HubPlaces): Looking => ({ ...hub, look: new Look(hub.dir) });
const looking = (hub: HubPlaces): Looking => (hub.look ? { ...hub, look: hub.look } : lookOnce(hub));

/** The part of `real` below the deepest folder it shares with `base` (both absolute). */
export function belowCommon(base: string, real: string, ci: boolean): string {
  const fold = (s: string | undefined): string | undefined => (ci ? s?.toLowerCase() : s);
  const [a, b] = [base.split(path.sep), real.split(path.sep)];
  let i = 0;
  while (i < a.length && i < b.length && fold(a[i]) === fold(b[i])) i++;
  return b.slice(i).join(path.sep);
}

// ------------------------------------------------------------------ the rules

/** Where disks are mounted. Each folder in them is the top of one; `/media/<person>/<disk>` is one level deeper. */
const DISKS = ["/Volumes", "/System/Volumes", "/mnt", "/media", "/run/media"];

function wholeDisk(real: string): boolean {
  const parent = path.dirname(real);
  return parent === real || DISKS.includes(real) || DISKS.includes(parent) || ["/media", "/run/media"].includes(path.dirname(parent));
}

const nameOf = (p: CodeProject): string => p.name || p.id;

/**
 * Why `folder` cannot be the code folder of project `id`, as a sentence that names it, or null. The disk is asked: only for a folder in
 * the hub, one that was confirmed here, or one that a person on this computer asks for. Its own folder, one in it and one above it are fine.
 * Whether it is there comes last: of a hidden folder, or one of another project, nobody learns which names are in it.
 */
export function codeFolderProblem(given: HubPlaces, id: string, folder: string): string | null {
  const hub = looking(given);
  return problemAt(hub, id, hub.look.now(folder));
}

function problemAt(hub: Looking, id: string, at: Spot): string | null {
  const { look } = hub;
  const { real } = at;
  const hubAt = look.at(hub.dir);
  if (real === path.parse(real).root) return "The code folder cannot be the whole disk. Choose a folder in it.";
  if (wholeDisk(real)) return `${real} is a whole disk, or holds the disks of this computer. Choose a folder in it.`;
  if (at.holds(look.at(os.homedir()))) return `${real} is or holds the home folder of the account that runs dP. Choose a folder in it.`;
  if (inPrivateFolder(real)) return `${real} is in a .git or .dp folder, which hold private files.`;
  if (isHidden(belowCommon(hubAt.real, real, look.ci))) return `${real} is hidden or in a hidden folder (a name starting with a dot). Hidden folders hold private files and are never shown.`;
  if (at.overlaps(look.at(keyDir()))) return `${real} is, holds or is in the folder where dP keeps its key.`;
  if (look.at(PACKAGE_ROOT).holds(at)) return `${real} is a folder of dP itself.`;

  if (at.holds(hubAt)) return `${real} is or holds the hub folder. Choose a folder of its own.`;
  if (at.overlaps(look.at(hubReferencePath(hub.dir)))) return `${real} is, holds or is in the folder "reference", which holds the hub's reference notes.`;
  const { projects, catalog } = hub.file;
  if (catalog !== null && at.overlaps(look.at(catalog))) return `${real} is, holds or is in the folder of the shared catalog.`;
  const other = projects.find((p) => p.id !== id && at.overlaps(look.at(p.path)));
  if (other) return `${real} is, holds or is in the folder of the project "${nameOf(other)}".`;
  const own = projects.find((p) => p.id === id);
  if (own && look.at(path.join(path.resolve(hub.dir, own.path), ARCH_DIR)).holds(at)) return `${real} is in the project's ${ARCH_DIR}/ folder, which holds the model and no code.`;

  let st: fs.Stats;
  try {
    st = fs.statSync(real);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? `The folder ${real} does not exist.` : `dP cannot read the folder ${real}.`;
  }
  if (!st.isDirectory()) return `${real} is not a folder.`;
  if (readableAsCode(real, hub.usersFile)) return `The users file (accounts and password hashes) is in ${real}, where dP could show it as code.`;
  try {
    fs.readdirSync(real);
  } catch {
    return `dP cannot read the folder ${real}.`;
  }
  return null;
}

// ------------------------------------------------------------------ the folder of a project

/** Whether an absolute path is inside the hub as it is written: nothing is asked of the disk but where the hub itself is. */
const insideByName = ({ dir, look }: Looking, abs: string): boolean => insideFolder(path.resolve(dir), abs, look.ci) || insideFolder(look.at(dir).real, abs, look.ci);
const insideHub = (hub: Looking, at: Spot): boolean => insideFolder(hub.look.at(hub.dir).real, at.real, hub.look.ci);

/** Whether two paths are the same as they are written: a disk that ignores letter case takes an accented letter in either of its forms too. */
function sameName(a: string, b: string, ci: boolean): boolean {
  const fold = (p: string): string => (ci ? p.normalize("NFC").toLowerCase() : p);
  return fold(a) === fold(b);
}

const off = (text: string): CodeAnswer => ({ kind: "off", problem: { text, plain: CODE_OFF_FOR_OTHERS } });

function isOwn(hub: Looking, p: CodeProject, at: Spot): boolean {
  const own = hub.look.at(p.path);
  return at.holds(own) && own.holds(at);
}

/** The real path that was confirmed on this computer for the code folder that `hub.json` names now, or null. A ModelError when the record cannot be used. */
function confirmedNow(hub: Looking, p: CodeProject): string | null {
  const entry = p.codeRoot === undefined ? undefined : hub.look.confirmed().get(p.id);
  return entry && p.codeRoot !== undefined && sameName(entry.named, namedFolder(hub.dir, p.codeRoot), hub.look.ci) ? entry.folder : null;
}

/** The code folder that `hub.json` names for project `id`, when dp may use it. */
export function codeAnswer(given: HubPlaces, id: string): CodeAnswer {
  const p = given.file.projects.find((x) => x.id === id);
  if (p?.codeRoot === undefined) return { kind: "own" };
  const hub = looking(given);
  const abs = path.resolve(hub.dir, p.codeRoot);
  const inside = insideByName(hub, abs);
  let confirmed: string | null = null;
  try {
    confirmed = confirmedNow(hub, p);
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    if (!inside) return off(`dP cannot tell whether somebody confirmed the folder ${abs} on this computer. ${e.message}`);
  }
  const notConfirmed: CodeAnswer = { kind: "off", problem: { text: NOT_CONFIRMED, plain: `The code folder of this project cannot be used. ${NOT_CONFIRMED}`, toConfirm: abs } };
  if (confirmed === null && !inside) return notConfirmed;
  const at = hub.look.now(abs);
  if (!insideHub(hub, at) && at.real !== confirmed) return notConfirmed;
  if (isOwn(hub, p, at)) return { kind: "own" };
  const why = problemAt(hub, id, at);
  return why === null ? { kind: "folder", real: at.real } : off(why);
}

/** Whether `hub.json` names a code folder for `p` whose place on the disk may be asked for: one in the hub, or one that was confirmed here. */
function mayLook(hub: Looking, p: CodeProject, abs: string): boolean {
  if (insideByName(hub, abs)) return true;
  try {
    return confirmedNow(hub, p) !== null;
  } catch {
    return false;
  }
}

/**
 * The code folders of the other projects that name one. One that may not be asked for is compared by its name alone. One that is or holds
 * the hub is no code folder (`problemAt`), and would be shared with every project in it: it is left out. `ask`: ask the disk about all of them.
 */
const othersCode = (hub: Looking, id: string, ask = false): { project: CodeProject; at: Spot; look: boolean }[] =>
  hub.file.projects.flatMap((project) => {
    if (project.id === id || project.codeRoot === undefined) return [];
    const abs = path.resolve(hub.dir, project.codeRoot);
    const look = ask || mayLook(hub, project, abs);
    const at = look ? hub.look.at(abs) : new Spot(abs, [], hub.look.ci);
    if (at.holds(hub.look.at(hub.dir)) || insideFolder(abs, path.resolve(hub.dir), hub.look.ci)) return [];
    return [{ project, at, look }];
  });

/** The other projects that read `folder`, a part of it, or a folder that holds it, by name. Only folders that `hub.json` names can: a project's own folder is never another's code folder. */
export function sharedWith(given: HubPlaces, id: string, folder: string): string[] {
  const hub = looking(given);
  const at = hub.look.now(folder);
  return othersCode(hub, id)
    .filter((o) => at.overlaps(o.at))
    .map((o) => nameOf(o.project));
}

/** Why a new project cannot have `folder`: another project reads code there. Or null. */
export function takenAsCode(hub: HubPlaces, folder: string): string | null {
  const [name] = sharedWith(hub, "", folder);
  return name === undefined ? null : `is in, or holds, the code folder of the project "${name}", whose people could then read this one`;
}

/** The code folders of the other projects, by their real paths: no new project can be made there. */
export const codeFoldersOfOthers = (hub: HubPlaces, id: string): string[] => othersCode(looking(hub), id).flatMap((o) => (o.look ? [o.at.real] : []));

/**
 * The code folders that a removal of `p` must not take, by their real paths: its own, and those of the other projects. The disk is asked
 * about every one, also when nobody confirmed it: a path can lead into the project's folder under another name of the hub, and what
 * `hub.json` calls code is never deleted.
 */
export function codeToKeep(given: HubPlaces, p: CodeProject): { own: string | null; others: string[] } {
  const hub = looking(given);
  const listed = hub.file.projects.includes(p) ? p.id : "";
  return { own: p.codeRoot === undefined ? null : hub.look.at(p.codeRoot).real, others: othersCode(hub, listed, true).map((o) => o.at.real) };
}

/** A folder as an answer shows it: relative to the hub when it is inside, otherwise absolute. */
export const shownFolder = (hubDir: string, abs: string): string => nameInside(path.resolve(hubDir), abs) ?? nameInside(realLoose(hubDir), abs) ?? abs;

/**
 * Confirm the code folders that `hub.json` names outside the hub, on this computer (`dp serve <hub> --hub --accept-code-folders`).
 * `lines`: one for each project that names a folder, which says what was not accepted before; `refused`: one of them cannot be used. A
 * ModelError when the record cannot be used.
 */
export function acceptCodeFolders(given: HubPlaces): { lines: string[]; refused: boolean } {
  const hub = lookOnce(given);
  const done = hub.file.projects.flatMap((p): { p: CodeProject; refused?: string; inside?: string; real?: string; notes?: string[] }[] => {
    if (p.codeRoot === undefined) return [];
    const abs = path.resolve(hub.dir, p.codeRoot);
    const at = hub.look.now(abs);
    const why = isOwn(hub, p, at) ? null : problemAt(hub, p.id, at);
    if (why !== null) return [{ p, refused: why }];
    // Only one that is written as a folder in the hub: a path that comes into it another way counts with a record (`codeAnswer`).
    if (insideHub(hub, at) && insideByName(hub, abs)) return [{ p, inside: shownFolder(hub.dir, at.real) }];
    const known = confirmedNow(hub, p) === at.real;
    if (!known) confirmFolder(hub.dir, p.id, { folder: at.real, named: namedFolder(hub.dir, p.codeRoot) });
    const leads = sameName(abs, at.real, hub.look.ci) ? [] : [`hub.json names ${abs}, which leads there`];
    return [{ p, real: at.real, notes: [...leads, known ? "accepted before" : "new"] }];
  });
  // Who else reads a folder is known once all of them are confirmed.
  const now = lookOnce(given);
  const lines = done.map(({ p, refused, inside, real, notes = [] }) => {
    if (real === undefined) return refused === undefined ? `${p.id}: ${inside} (in the hub, so there is nothing to accept)` : `${p.id}: not accepted. ${refused}`;
    const others = sharedWith(now, p.id, real);
    return `${p.id}: ${real} (${[...notes, ...(others.length ? [`shared with ${others.join(", ")}`] : [])].join("; ")})`;
  });
  return { lines, refused: done.some((d) => d.refused !== undefined) };
}

// ------------------------------------------------------------------ choosing one

/** A folder that a person may choose. `codeRoot`: as `hub.json` gets it; null: the project's own folder. */
export interface CodeChoice {
  codeRoot: string | null;
  /** Its real path; null for the project's own folder. */
  real: string | null;
  /** It needs an entry in the record of this computer. */
  outside: boolean;
}
export const OWN_FOLDER: CodeChoice = { codeRoot: null, real: null, outside: false };

/**
 * Check the folder a person typed for project `id` of `hub` (whose list already holds the project, also a new one). `here`: they are at
 * the computer that runs dp. `leadsTo`: the folder they were told that the path leads to. Throws `OnlyInsideHub`, `LeadsTo`, or a
 * ModelError with the reason; changes nothing.
 */
export function chooseCodeFolder(given: HubPlaces, id: string, typed: string, here: boolean, leadsTo?: string): CodeChoice {
  const written = typed.trim();
  if (!written) throw new ModelError("Name the code folder, or leave it out for the project's own folder.");
  if (ONE_LINE_BAD.test(written)) throw new ModelError("The code folder has a character in its name that dP does not take.");
  const hub = looking(given);
  const abs = path.resolve(hub.dir, written);
  if (!here && !insideByName(hub, abs)) throw new OnlyInsideHub();
  if (/^~(?:[\\/]|$)/.test(written)) throw new ModelError('Write the whole path of the folder: dP does not know what "~" stands for.');
  const at = hub.look.now(abs);
  const outside = !insideHub(hub, at);
  if (!here && outside) throw new OnlyInsideHub(); // a link in the hub leads out
  const p = hub.file.projects.find((x) => x.id === id);
  if (p && isOwn(hub, p, at)) return OWN_FOLDER;
  const why = problemAt(hub, id, at);
  if (why !== null) throw new ModelError(why);
  if (outside && leadsTo !== at.real && !sameName(abs, at.real, hub.look.ci)) throw new LeadsTo(at.real);
  return { codeRoot: outside ? written : shownFolder(hub.dir, at.real), real: at.real, outside };
}
