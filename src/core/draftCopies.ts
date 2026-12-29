/**
 * The copies that make an agent's changes of a draft easy to look at, to take out one by one and to put back (Wave 36, DRF-03):
 * one folder for each run of an agent's changes, beside the copies of applied drafts (recovery.ts), outside git.
 *
 *   .dp/trash/.gitignore                                  `*`
 *   .dp/trash/drafts/<draft ID>/<n>/run.json              when the run began, by whom, whether the agent made the draft, and the hashes of `before/`
 *   .dp/trash/drafts/<draft ID>/<n>/before/               the draft's model before the run
 *   .dp/trash/drafts/<draft ID>/<n>/before/base/          its copy of main then
 *   .dp/trash/drafts/<draft ID>/<n>/after-<k>/            the model as the agent left it, and change.json: when, and its hash. The highest <k> counts
 *
 * A run is all that an agent changed in a row. It goes on while the draft is still as the agent left it: what the page saves by itself when
 * somebody opens a diagram does not count (`onlyPlacesAdded`). When anybody else changed the draft, or its copy of main, or another agent
 * works in it now, the next change begins a new run, so that nobody's work is ever taken for the agent's.
 *
 * Nothing here holds the project: everything is on this computer only, and gone with `.dp/`. The last `RUNS_KEPT` runs of a draft are kept, and
 * none that is older than `TRASH_DAYS` days, once dp clears up (as in recovery.ts). A draft that is discarded or applied takes its copies along.
 *
 * As in recovery.ts the folders are closed to other accounts (0700, files 0600), each level is looked at before it is used and must be a
 * real folder, nothing is read, written or removed through a link, and no path is ever read from a file: the names are digits, or those that a
 * model has. Each part is made under another name and gets its own with one rename, and goes the same way, so a process that is stopped half
 * way leaves nothing that counts. The hashes tell a copy that was damaged or changed by hand: it is listed as one that cannot be used.
 *
 * Whoever writes here holds the project's lock (modelLock.ts), so there is one writer at a time. A reader does not: it looks again when what it
 * reads was replaced meanwhile.
 */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DECISIONS_DIR } from "./decisions.js";
import { BASE_DIR, DRAFT_ID_RE, onlyPlacesAdded, readModelFiles, sameModelFiles, type ModelFiles } from "./draftFiles.js";
import { removeEmptyFolder } from "./fileJournal.js";
import { logError } from "./logContext.js";
import { FolderProblem, privateFolder } from "./privateFolder.js";
import { NoCopy, TRASH_DAYS } from "./recovery.js";
import { isObj, readPlainFile, realFolder, stableJson } from "./util.js";
import type { AgentMark } from "../shared/types.js";

const LEVELS = [".dp", "trash", "drafts"] as const;
/** The folder of the copies, as a person is told of it. Never with the ID of a draft: not everybody may know that. */
export const COPIES_FOLDER = LEVELS.join("/");
/** How many runs of a draft are kept. */
export const RUNS_KEPT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_RE = /^[1-9]\d{0,8}$/;
const RUN_MAX = 999_999_999;
const AFTER_RE = /^after-([1-9]\d{0,8})$/;
/** What is not finished, or on its way out. */
const TEMP_RE = /^\.(?:new|old)-[0-9a-f]{12}$/;
const RUN_FILE = "run.json";
const CHANGE_FILE = "change.json";
const BEFORE = "before";
/** The longest name in a record that dp shows. */
const NAME_MAX = 1_000;

/** A draft's model, and its copy of main. */
export interface DraftParts {
  model: ModelFiles;
  base: ModelFiles;
}

/** What is known of a run beside the versions. */
interface RunFacts {
  began: string;
  last: string;
  by: string;
  /** The agent made the draft with it. */
  made: boolean;
  /** `agent` in draft.json before the run. */
  agent: AgentMark | null;
}

/** A run that can be used: the draft before it and as the agent left it. */
export interface DraftRun extends RunFacts {
  run: number;
  before: DraftParts;
  after: ModelFiles;
}

/** One that cannot, with why as a sentence. */
export interface DamagedRun {
  run: number;
  problem: string;
}

export const isUsable = (r: DraftRun | DamagedRun): r is DraftRun => !("problem" in r);

/** An agent's change that is about to be written. */
export interface NewChange {
  /** The draft as it is on disk, and as it will be. */
  before: DraftParts;
  after: ModelFiles;
  at: string;
  by: string;
  made: boolean;
  agent: AgentMark | null;
}

/** What `keep` made. */
export interface KeptChange {
  /** The change was not written after all: the copies are as they were. Never throws. */
  undo(): void;
  /** It was: what it takes the place of goes, and the oldest runs. Never throws. */
  done(): void;
}

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "error";
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isName = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= NAME_MAX;

/** `agent` as draft.json and run.json hold it: a time that parses, and a name; else null. */
export const agentMark = (v: unknown): AgentMark | null => (isObj(v) && isTime(v.at) && isName(v.by) ? { at: v.at, by: v.by } : null);

/** One text for what model files hold, whatever their order. */
function hashOf(files: ModelFiles): string {
  const hash = createHash("sha256");
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${Buffer.byteLength(name)}:${name}${data.length}:`).update(data);
  return hash.digest("hex");
}

/** A JSON object of dp's own in `dir`; null when it is not there or is none. */
function readRecord(dir: string, name: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(readPlainFile(path.join(dir, name))?.toString("utf-8") ?? "null");
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

const namesIn = (dir: string): string[] => (realFolder(dir) ? fs.readdirSync(dir) : []);

/** The folders in `dir` whose name is a number (after `prefix`), the highest first. A link is none. */
const numbered = (dir: string, re: RegExp): { name: string; n: number }[] =>
  namesIn(dir)
    .flatMap((name) => {
      const m = re.exec(name);
      return m && realFolder(path.join(dir, name)) ? [{ name, n: Number(m[1] ?? m[0]) }] : [];
    })
    .sort((a, b) => b.n - a.n);

/** Write model files into a new folder. */
function putFiles(dir: string, files: ModelFiles): void {
  fs.mkdirSync(dir, { mode: 0o700 });
  if ([...files.keys()].some((f) => path.dirname(f) === DECISIONS_DIR)) fs.mkdirSync(path.join(dir, DECISIONS_DIR), { mode: 0o700 });
  for (const [f, data] of files) putFile(path.join(dir, f), data);
}

/** (Straight into its place: the folder has no name that counts yet.) */
const putFile = (file: string, data: Buffer | string): void => fs.writeFileSync(file, data, { mode: 0o600, flag: "wx" });

const temp = (kind: "new" | "old"): string => `.${kind}-${randomBytes(6).toString("hex")}`;

export class DraftCopies {
  constructor(private readonly root: string) {}

  /** The folder of a draft's copies, or null when it is not there. `make`: make what is missing. Throws `NoCopy` for a link or a file on the way, and when it cannot be made. */
  private folder(id: string | null, make: boolean): string | null {
    if (id !== null && !DRAFT_ID_RE.test(id)) throw new NoCopy("the draft has no ID that dp gives");
    try {
      return privateFolder(this.root, id === null ? LEVELS : [...LEVELS, id], LEVELS.length - 2, make);
    } catch (e) {
      if (!(e instanceof FolderProblem)) throw e;
      const at = e.rel.split("/").slice(0, LEVELS.length).join("/");
      throw new NoCopy(e.kind === "plain" ? `${at} must hold plain folders only, not a link or a file` : `dp cannot write ${at} (${e.code})`);
    }
  }

  /** The numbers of the runs that are kept of a draft, the newest first. None also where they cannot be looked at. */
  private numbers(id: string): number[] {
    try {
      const dir = this.folder(id, false);
      return dir === null ? [] : numbered(dir, RUN_RE).map(({ n }) => n);
    } catch {
      return []; // a link in the place of a folder: nothing of dp's is behind it
    }
  }

  /** The runs of a draft that are kept, the newest first. Never throws. */
  runs(id: string): (DraftRun | DamagedRun)[] {
    return this.numbers(id)
      .slice(0, RUNS_KEPT)
      .flatMap((n) => this.read(id, n) ?? []);
  }

  /** One run; null when it is not kept (any more). Never throws. */
  read(id: string, run: number): DraftRun | DamagedRun | null {
    if (!this.numbers(id).includes(run)) return null;
    for (let i = 0; i < 3; i++) {
      const was = this.stamp(id, run);
      const found = this.readOnce(id, run);
      if (found) return found;
      if (was === this.stamp(id, run)) break; // else the agent went on meanwhile, and the folder that was read is gone
    }
    return this.numbers(id).includes(run)
      ? { run, problem: `The copy of these changes on this computer (${COPIES_FOLDER}/${id}/${run}) is damaged or not whole, so they can only be changed by hand.` }
      : null;
  }

  private stamp(id: string, run: number): string {
    try {
      const dir = this.folder(id, false);
      return dir === null
        ? ""
        : namesIn(path.join(dir, String(run)))
            .sort()
            .join("/");
    } catch {
      return "";
    }
  }

  private readOnce(id: string, run: number): DraftRun | null {
    try {
      const drafts = this.folder(id, false);
      if (drafts === null) return null;
      const dir = path.join(drafts, String(run));
      const [before, base] = [path.join(dir, BEFORE), path.join(dir, BEFORE, BASE_DIR)];
      const [after] = numbered(dir, AFTER_RE);
      if (!after || ![dir, before, base].every(realFolder)) return null;
      const [facts, change] = [readRecord(dir, RUN_FILE), readRecord(path.join(dir, after.name), CHANGE_FILE)];
      if (!facts || !change || !isTime(facts.began) || !isName(facts.by) || typeof facts.made !== "boolean" || !isTime(change.last)) return null;
      const agent = agentMark(facts.agent);
      if (agent === null && facts.agent !== null) return null;
      const out = { before: { model: readModelFiles(before), base: readModelFiles(base) }, after: readModelFiles(path.join(dir, after.name)) };
      if (hashOf(out.before.model) !== facts.before || hashOf(out.before.base) !== facts.base || hashOf(out.after) !== change.after) return null;
      return { run, began: facts.began, last: change.last, by: facts.by, made: facts.made, agent, ...out };
    } catch {
      return null; // something could not be read
    }
  }

  /**
   * Keep what an agent's change needs, before it is written: a new run, or how the newest one ends now. Throws `NoCopy`, and nothing has
   * changed then; whoever writes the change after it calls one of the two functions.
   */
  keep(id: string, change: NewChange): KeptChange {
    const dir = this.folder(id, true)!; // made, or it throws
    try {
      for (const name of fs.readdirSync(dir)) if (TEMP_RE.test(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      const [newest] = this.numbers(id);
      const last = newest === undefined ? null : this.read(id, newest);
      const goesOn = last && isUsable(last) && !change.made && sameRun(last, change);
      return goesOn ? this.goOn(id, dir, last.run, change) : this.begin(id, dir, (newest ?? 0) + 1, change);
    } catch (e) {
      this.tidy(id);
      throw e instanceof NoCopy ? e : new NoCopy(`dp cannot write ${COPIES_FOLDER} (${codeOf(e)})`);
    }
  }

  private begin(id: string, dir: string, run: number, change: NewChange): KeptChange {
    if (run > RUN_MAX || fs.existsSync(path.join(dir, String(run)))) throw new NoCopy(`something in ${COPIES_FOLDER} is in the way: remove the folder of this draft there`);
    const { model, base } = change.before;
    this.put(dir, path.join(dir, String(run)), (at) => {
      putFiles(path.join(at, BEFORE), model);
      putFiles(path.join(at, BEFORE, BASE_DIR), base);
      putAfter(path.join(at, "after-1"), change);
      const facts = { began: change.at, by: change.by, made: change.made, agent: change.agent, before: hashOf(model), base: hashOf(base) };
      putFile(path.join(at, RUN_FILE), stableJson({ readMe: README, ...facts }));
    });
    return { undo: () => this.drop(id, dir, String(run)), done: () => this.keepLast(id) };
  }

  private goOn(id: string, dir: string, run: number, change: NewChange): KeptChange {
    const at = path.join(dir, String(run));
    const had = numbered(at, AFTER_RE);
    const next = (had[0]?.n ?? 0) + 1;
    this.put(dir, path.join(at, `after-${next}`), (tmp) => putAfter(tmp, change), false);
    return {
      undo: () => this.drop(id, dir, String(run), `after-${next}`),
      done: () => {
        for (const { name } of had) this.drop(id, dir, String(run), name);
        this.keepLast(id);
      },
    };
  }

  /** Fill a new folder with `fill` and give it its name as the last thing. `make`: the folder itself is made here too. */
  private put(dir: string, to: string, fill: (at: string) => void, make = true): void {
    const at = path.join(dir, temp("new"));
    try {
      if (make) fs.mkdirSync(at, { mode: 0o700 });
      fill(at);
      fs.renameSync(at, to);
    } catch (e) {
      fs.rmSync(at, { recursive: true, force: true });
      throw e;
    }
  }

  /** Take away a folder of a draft's copies: out of its place with one rename, then with all that it holds. Never throws. */
  private drop(id: string, dir: string, ...names: string[]): void {
    try {
      const gone = path.join(dir, temp("old"));
      fs.renameSync(path.join(dir, ...names), gone);
      fs.rmSync(gone, { recursive: true, force: true });
    } catch (e) {
      logError(`Could not remove ${COPIES_FOLDER}/${id}/${names.join("/")}:`, e);
    }
    this.tidy(id);
  }

  /** Remove the folders that hold nothing. */
  private tidy(id: string): void {
    try {
      const dir = this.folder(id, false);
      if (dir === null) return;
      removeEmptyFolder(dir);
      removeEmptyFolder(path.dirname(dir));
    } catch {
      /* a link in the place of a folder: it stays */
    }
  }

  private keepLast(id: string): void {
    try {
      const dir = this.folder(id, false);
      if (dir !== null) for (const n of this.numbers(id).slice(RUNS_KEPT)) this.drop(id, dir, String(n));
    } catch (e) {
      logError(`Could not clear ${COPIES_FOLDER}:`, e);
    }
  }

  /** Remove all copies of a draft: it was discarded or applied, or its ID is used again. Whether there were any that could be used. Never throws. */
  remove(id: string): boolean {
    try {
      const dir = this.folder(id, false);
      if (dir === null) return false;
      const had = this.numbers(id).length > 0;
      fs.rmSync(dir, { recursive: true, force: true });
      removeEmptyFolder(path.dirname(dir));
      return had;
    } catch (e) {
      // A link at one of the levels is a choice of the person's, and nothing of dp's is behind it.
      if (!(e instanceof NoCopy)) logError(`Could not remove ${COPIES_FOLDER}/${id}:`, e);
      return false;
    }
  }

  /** The IDs of the drafts that have copies. Never throws. */
  private ids(): string[] {
    try {
      const dir = this.folder(null, false);
      return dir === null ? [] : namesIn(dir).filter((name) => DRAFT_ID_RE.test(name) && realFolder(path.join(dir, name)));
    } catch {
      return [];
    }
  }

  /** At a start and after an apply: remove the runs whose folder changed last before `TRASH_DAYS`, and what a stopped process left then. Never throws. */
  dropOlderThan(now: number): void {
    for (const id of this.ids()) {
      try {
        const dir = this.folder(id, false);
        if (dir === null) continue;
        for (const name of fs.readdirSync(dir)) {
          const at = path.join(dir, name);
          if ((RUN_RE.test(name) || TEMP_RE.test(name)) && realFolder(at) && fs.lstatSync(at).mtimeMs < now - TRASH_DAYS * DAY_MS) this.drop(id, dir, name);
        }
        this.tidy(id);
      } catch (e) {
        logError(`Could not clear ${COPIES_FOLDER}:`, e);
      }
    }
  }

  /** What the model files of all copies say: a stored file that one of them names must not be removed (attachmentRefs.ts), or bringing it back would bring a reference to nothing. */
  *texts(): Iterable<string> {
    for (const id of this.ids()) {
      for (const n of this.numbers(id)) {
        const drafts = this.folder(id, false);
        if (drafts === null) continue;
        const dir = path.join(drafts, String(n));
        const before = path.join(dir, BEFORE);
        for (const at of [before, path.join(before, BASE_DIR), ...numbered(dir, AFTER_RE).map(({ name }) => path.join(dir, name))]) {
          if (realFolder(dir) && realFolder(before) && realFolder(at)) for (const data of readModelFiles(at).values()) yield data.toString("utf-8");
        }
      }
    }
  }
}

/** The model as the agent leaves it. */
function putAfter(dir: string, { after, at }: NewChange): void {
  putFiles(dir, after);
  putFile(path.join(dir, CHANGE_FILE), stableJson({ last: at, after: hashOf(after) }));
}

/** Whether an agent's change goes on with a run: the draft is as the agent left it, on the same copy of main. Places that the page saved by itself, when somebody opened a diagram, do not count. */
function sameRun(last: DraftRun, { by, before }: NewChange): boolean {
  if (last.by !== by || !sameModelFiles(last.before.base, before.base)) return false;
  const decisions = (files: ModelFiles): ModelFiles => new Map([...files].filter(([f]) => path.dirname(f) === DECISIONS_DIR));
  return sameModelFiles(last.after, before.model) || (sameModelFiles(decisions(last.after), decisions(before.model)) && onlyPlacesAdded(last.after, before.model));
}

/** For a person who looks into the folder without knowing dp. */
const README = [
  "dp (designPerspectives) made this folder before a coding agent changed a draft. It holds the draft as it was, so that a person can take out what the agent changed.",
  "dp does that itself: open the draft and look at what the agent changed. By hand: stop dp, then copy the files of before/ over those in the draft's folder, architecture/drafts/<draft>/. The folder before/base/ is the draft's copy of the main model at that time.",
  `dp keeps the last ${RUNS_KEPT} of these folders for each draft, and deletes one that is older than ${TRASH_DAYS} days the next time it starts. They go with the draft when it is applied or discarded.`,
];
