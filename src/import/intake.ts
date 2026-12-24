/**
 * The intake: the answers to the questions the code cannot give (COD-02), saved as
 * `architecture/import/intake.json` so a re-run is repeatable and the answers are editable.
 * JSON only. The parser is strict: unknown keys are rejected and every problem names its field
 * (`scope.include[1]`). Missing fields take their defaults, so an empty or absent file is valid.
 *
 * `settings` holds the numbers the scan and the analysis use; the defaults are guesses to adjust on real
 * repositories (backlog, "Still open").
 */

import fs from "node:fs";
import path from "node:path";
import { ModelError } from "../core/modelEdits.js";
import { insideFolder } from "../core/projectRemoval.js";
import { atomicWrite, isObj, realLoose, stableJson, type Obj } from "../core/util.js";
import { secretIn } from "../assistant/redact.js";
import { fill } from "./interviewFamilies.js";
import { TEXTS } from "./interviewTexts.js";
import type { Intake, IntakeDepth, IntakeError, IntakeSettings, KnownService } from "../shared/types.js";

export type { Intake, IntakeError, IntakeSettings };
export type Depth = IntakeDepth;
export const DEPTHS: Depth[] = ["c1", "c2", "c3", "c4"];

export const DEFAULT_SETTINGS: IntakeSettings = {
  maxFiles: 20000,
  maxFileBytes: 524288,
  maxDepth: 25,
  componentDepth: 2,
  componentMinFiles: 2,
  secondsPerItem: 20,
  stepByStep: { files: 300, containers: 5, passes: 2 },
  passBudgetTokens: 100000,
};

export function defaultIntake(): Intake {
  return {
    schemaVersion: 1,
    system: { name: "", purpose: "" },
    audience: "",
    scope: { include: [], exclude: [], otherRepos: [] },
    depth: "c4",
    ownership: "",
    runtime: "",
    glossary: [],
    mustNotOpen: [],
    services: [],
    settings: { ...DEFAULT_SETTINGS, stepByStep: { ...DEFAULT_SETTINGS.stepByStep } },
  };
}

/** Folder of the import files of a project folder (the one that holds `architecture/`). */
export function importDir(projectDir: string): string {
  return path.join(projectDir, "architecture", "import");
}

/** What `architecture/import/.gitignore` lists: the handoff folder and the typed description hold excerpts of the code and of what a person wrote, which should not be committed by accident. BMO's answers for the cards are sealed with this computer's key, so they are of no use on another. The import files and reviews stay committable (they are the record of a review; `checkImport` keeps secrets out of them). */
export const IMPORT_GITIGNORE = ["handoff/", "handoff-description.txt", "files/*.source.txt", "bmo-suggestions.json"];

/**
 * Make sure `<importDir>/.gitignore` lists `IMPORT_GITIGNORE` (created on the first write; lines a person added are kept). A
 * repository can hold a link there: what it leads to is never read, since its text would then stand in a file that is
 * committed, and never written. The link gives way to a file with dp's own lines. Where the folder itself leads out of the
 * project (`leavesProject`), nothing is written and this throws a ModelError.
 */
export function ensureImportGitignore(dir: string): void {
  if (leadsOut(path.resolve(dir, ".."), realLoose(dir))) throw new ModelError("architecture/import leads out of the project through a link, so dp writes nothing there.");
  const file = path.join(dir, ".gitignore");
  let text = "";
  try {
    if (!fs.lstatSync(file).isSymbolicLink()) text = fs.readFileSync(file, "utf-8");
  } catch {
    // Not there yet.
  }
  const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
  const missing = IMPORT_GITIGNORE.filter((l) => !have.has(l));
  if (!missing.length) return;
  fs.mkdirSync(dir, { recursive: true });
  // The rename at the end of an atomic write puts the new file in the place of a link.
  atomicWrite(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${text ? "" : "# Written by dp: excerpts of the code and what people typed. Do not commit.\n"}${missing.join("\n")}\n`);
}

/** The deepest `settings.componentDepth` the intake takes. */
export const COMPONENT_DEPTH_MAX = 10;
const MAX_TEXT = 5000;
const MAX_LIST = 500;
const MAX_GLOB = 300;
const MATCH_KEYS = ["npm", "pypi", "go", "maven", "cargo", "gem", "composer", "nuget", "image", "host"] as const;

class Parser {
  errors: IntakeError[] = [];
  err(p: string, message: string): void {
    this.errors.push({ path: p, message });
  }
  /** The object at `p`, or null (with an error) if it is not one. Unknown keys are errors. */
  obj(v: unknown, p: string, keys: readonly string[]): Obj | null {
    if (!isObj(v)) {
      this.err(p, "must be an object");
      return null;
    }
    for (const k of Object.keys(v)) if (!keys.includes(k)) this.err(p ? `${p}.${k}` : k, "unknown field");
    return v;
  }
  text(v: unknown, p: string, fallback: string): string {
    if (v === undefined) return fallback;
    if (typeof v !== "string") {
      this.err(p, "must be text");
      return fallback;
    }
    if (v.length > MAX_TEXT) {
      this.err(p, `must be at most ${MAX_TEXT} characters`);
      return fallback;
    }
    return v.trim();
  }
  list(v: unknown, p: string, each: (item: unknown, ip: string) => void): void {
    if (!Array.isArray(v)) {
      this.err(p, "must be a list");
      return;
    }
    if (v.length > MAX_LIST) this.err(p, `must have at most ${MAX_LIST} entries`);
    v.slice(0, MAX_LIST).forEach((x, i) => each(x, `${p}[${i}]`));
  }
  globs(v: unknown, p: string): string[] {
    const out: string[] = [];
    if (v === undefined) return out;
    this.list(v, p, (x, ip) => {
      if (typeof x !== "string" || x.trim() === "") return this.err(ip, "must be a non-empty glob");
      const g = x.trim().replace(/\\/g, "/");
      if (g.length > MAX_GLOB) return this.err(ip, `must be at most ${MAX_GLOB} characters`);
      if (g.startsWith("/") || /^[A-Za-z]:/.test(g)) return this.err(ip, "must be relative to the code root");
      if (g.split("/").includes("..")) return this.err(ip, 'must not contain ".."');
      if (g.includes("\u0000")) return this.err(ip, "must not contain a NUL character");
      out.push(g);
    });
    return out;
  }
  strings(v: unknown, p: string): string[] {
    const out: string[] = [];
    if (v === undefined) return out;
    this.list(v, p, (x, ip) => {
      if (typeof x !== "string" || x.trim() === "") return this.err(ip, "must be non-empty text");
      if (x.length > MAX_TEXT) return this.err(ip, `must be at most ${MAX_TEXT} characters`);
      out.push(x.trim());
    });
    return out;
  }
  int(v: unknown, p: string, fallback: number, min: number, max: number): number {
    if (v === undefined) return fallback;
    if (typeof v !== "number" || !Number.isInteger(v)) {
      this.err(p, "must be a whole number");
      return fallback;
    }
    if (v < min || v > max) {
      this.err(p, `must be between ${min} and ${max}`);
      return fallback;
    }
    return v;
  }
}

function parseService(ps: Parser, v: unknown, p: string): KnownService | null {
  const o = ps.obj(v, p, ["match", "system", "category", "archType"]);
  if (!o) return null;
  const system = ps.text(o.system, `${p}.system`, "");
  const category = ps.text(o.category, `${p}.category`, "");
  if (!system) ps.err(`${p}.system`, "is required");
  if (!category) ps.err(`${p}.category`, "is required");
  const m = ps.obj(o.match, `${p}.match`, MATCH_KEYS);
  const match: KnownService["match"] = {};
  if (m) {
    for (const k of MATCH_KEYS) if (m[k] !== undefined) match[k] = ps.strings(m[k], `${p}.match.${k}`);
    if (!Object.values(match).some((l) => l && l.length)) ps.err(`${p}.match`, "needs at least one name to match");
  }
  const svc: KnownService = { match, system, category };
  if (o.archType !== undefined) {
    const a = ps.text(o.archType, `${p}.archType`, "");
    if (a) svc.archType = a;
  }
  return system && category ? svc : null;
}

/**
 * Check `data` (parsed JSON) and fill in defaults. With errors, the result still holds every field that
 * was valid, but must not be used: show the errors.
 */
export function parseIntake(data: unknown): { intake: Intake; errors: IntakeError[] } {
  const d = defaultIntake();
  const ps = new Parser();
  const top = ps.obj(data, "", ["schemaVersion", "system", "audience", "scope", "depth", "ownership", "runtime", "glossary", "mustNotOpen", "services", "settings"]);
  if (!top) return { intake: d, errors: ps.errors };
  if (top.schemaVersion !== undefined && top.schemaVersion !== 1) ps.err("schemaVersion", "must be 1");

  if (top.system !== undefined) {
    const s = ps.obj(top.system, "system", ["name", "purpose"]);
    if (s) {
      d.system.name = ps.text(s.name, "system.name", "");
      d.system.purpose = ps.text(s.purpose, "system.purpose", "");
    }
  }
  d.audience = ps.text(top.audience, "audience", "");
  d.ownership = ps.text(top.ownership, "ownership", "");
  d.runtime = ps.text(top.runtime, "runtime", "");

  if (top.scope !== undefined) {
    const s = ps.obj(top.scope, "scope", ["include", "exclude", "otherRepos"]);
    if (s) {
      d.scope.include = ps.globs(s.include, "scope.include");
      d.scope.exclude = ps.globs(s.exclude, "scope.exclude");
      d.scope.otherRepos = ps.strings(s.otherRepos, "scope.otherRepos");
    }
  }

  if (top.depth !== undefined) {
    if (typeof top.depth === "string" && (DEPTHS as string[]).includes(top.depth)) d.depth = top.depth as Depth;
    else ps.err("depth", `must be one of ${DEPTHS.join(", ")}`);
  }

  if (top.glossary !== undefined) {
    ps.list(top.glossary, "glossary", (x, ip) => {
      const g = ps.obj(x, ip, ["term", "means"]);
      if (!g) return;
      const term = ps.text(g.term, `${ip}.term`, "");
      const means = ps.text(g.means, `${ip}.means`, "");
      if (!term) ps.err(`${ip}.term`, "is required");
      if (!means) ps.err(`${ip}.means`, "is required");
      if (term && means) d.glossary.push({ term, means });
    });
  }

  d.mustNotOpen = ps.globs(top.mustNotOpen, "mustNotOpen");

  if (top.services !== undefined) {
    ps.list(top.services, "services", (x, ip) => {
      const s = parseService(ps, x, ip);
      if (s) d.services.push(s);
    });
  }

  if (top.settings !== undefined) {
    const s = ps.obj(top.settings, "settings", ["maxFiles", "maxFileBytes", "maxDepth", "componentDepth", "componentMinFiles", "secondsPerItem", "stepByStep", "passBudgetTokens"]);
    if (s) {
      const st = d.settings;
      st.maxFiles = ps.int(s.maxFiles, "settings.maxFiles", st.maxFiles, 1, 1_000_000);
      st.maxFileBytes = ps.int(s.maxFileBytes, "settings.maxFileBytes", st.maxFileBytes, 1, 100_000_000);
      st.maxDepth = ps.int(s.maxDepth, "settings.maxDepth", st.maxDepth, 1, 100);
      st.componentDepth = ps.int(s.componentDepth, "settings.componentDepth", st.componentDepth, 1, COMPONENT_DEPTH_MAX);
      st.componentMinFiles = ps.int(s.componentMinFiles, "settings.componentMinFiles", st.componentMinFiles, 1, 1000);
      st.secondsPerItem = ps.int(s.secondsPerItem, "settings.secondsPerItem", st.secondsPerItem, 1, 3600);
      st.passBudgetTokens = ps.int(s.passBudgetTokens, "settings.passBudgetTokens", st.passBudgetTokens, 1000, 100_000_000);
      if (s.stepByStep !== undefined) {
        const t = ps.obj(s.stepByStep, "settings.stepByStep", ["files", "containers", "passes"]);
        if (t) {
          st.stepByStep.files = ps.int(t.files, "settings.stepByStep.files", st.stepByStep.files, 0, 10_000_000);
          st.stepByStep.containers = ps.int(t.containers, "settings.stepByStep.containers", st.stepByStep.containers, 0, 100_000);
          st.stepByStep.passes = ps.int(t.passes, "settings.stepByStep.passes", st.stepByStep.passes, 0, 1000);
        }
      }
    }
  }
  return { intake: d, errors: ps.errors };
}

/**
 * The texts of `next` that look like a secret, by field, in the words of the guided import: `intake.json` is committed. Asked
 * where a person saves the intake, never of a stored file, which must still open. An entry of `services` that is stored as it is
 * passes: the form does not show that list, so nobody could mend it there.
 */
export function intakeSecrets(next: Intake, stored: Intake): IntakeError[] {
  const out: IntakeError[] = [];
  const look = (p: string, text: string): boolean => {
    const why = text ? secretIn(text) : null;
    if (why) out.push({ path: p, message: fill(TEXTS.secret, { why }) });
    return why !== null;
  };
  const list = (p: string, entries: readonly string[]): void => {
    // Also as one text: a name on one line and its value on the next.
    if (!entries.map((x, i) => look(`${p}[${i}]`, x)).includes(true)) look(p, entries.join("\n"));
  };
  look("system.name", next.system.name);
  look("system.purpose", next.system.purpose);
  look("audience", next.audience);
  look("ownership", next.ownership);
  look("runtime", next.runtime);
  list("scope.include", next.scope.include);
  list("scope.exclude", next.scope.exclude);
  list("scope.otherRepos", next.scope.otherRepos);
  next.glossary.forEach((g, i) => {
    const term = look(`glossary[${i}].term`, g.term);
    // "DB_PASSWORD" and "hunter2" pass one by one. Only for a single word, as for the glossary of the guided import.
    if (!look(`glossary[${i}].means`, g.means) && !term && !/\s/.test(g.means)) look(`glossary[${i}].means`, `${g.term}: ${g.means}`);
  });
  list("mustNotOpen", next.mustNotOpen);
  const kept = new Set(stored.services.map((s) => stableJson(s)));
  next.services.forEach((s, i) => {
    if (kept.has(stableJson(s))) return;
    const p = `services[${i}]`;
    look(`${p}.system`, s.system);
    look(`${p}.category`, s.category);
    look(`${p}.archType`, s.archType ?? "");
    for (const k of MATCH_KEYS) list(`${p}.match.${k}`, s.match[k] ?? []);
  });
  return out;
}

/** The intake in its stored key order (stable, for a clean `git diff`). */
export function intakeData(i: Intake): Obj {
  return {
    schemaVersion: 1,
    system: { name: i.system.name, purpose: i.system.purpose },
    audience: i.audience,
    scope: { include: i.scope.include, exclude: i.scope.exclude, otherRepos: i.scope.otherRepos },
    depth: i.depth,
    ownership: i.ownership,
    runtime: i.runtime,
    glossary: i.glossary.map((g) => ({ term: g.term, means: g.means })),
    mustNotOpen: i.mustNotOpen,
    services: i.services.map((s) => {
      const match: Obj = {};
      for (const k of MATCH_KEYS) if (s.match[k]) match[k] = s.match[k];
      const o: Obj = { match, system: s.system, category: s.category };
      if (s.archType) o.archType = s.archType;
      return o;
    }),
    settings: {
      maxFiles: i.settings.maxFiles,
      maxFileBytes: i.settings.maxFileBytes,
      maxDepth: i.settings.maxDepth,
      componentDepth: i.settings.componentDepth,
      componentMinFiles: i.settings.componentMinFiles,
      secondsPerItem: i.settings.secondsPerItem,
      stepByStep: { files: i.settings.stepByStep.files, containers: i.settings.stepByStep.containers, passes: i.settings.stepByStep.passes },
      passBudgetTokens: i.settings.passBudgetTokens,
    },
  };
}

export const intakePath = (projectDir: string): string => path.join(importDir(projectDir), "intake.json");

export const OUTSIDE = "it leads out of the project through a link";

/**
 * Whether a file of `architecture/import/` is really somewhere outside its project. A repository can hold a link there, as the
 * file or as the folder `import/`, that leads into another project of the hub or to any file of this computer: dp would show it
 * to everyone who may open this project, and write into it. An `architecture/` that is itself a link is the project's own
 * choice, and dp follows it for the model too: what is really in there counts as inside.
 */
export const leavesProject = (file: string): boolean => leadsOut(path.resolve(path.dirname(file), ".."), realLoose(file));

/** `real`: a real path. Outside the project of the folder `architecture`, and outside the folder that one really is. */
const leadsOut = (architecture: string, real: string): boolean => !insideFolder(realLoose(path.dirname(architecture)), real) && !insideFolder(realLoose(architecture), real);

/**
 * Why a file of `architecture/import/` cannot be read although something is there (no read permission, a folder by that name, a
 * link that leads nowhere), or must not be (`leavesProject`), or null: it can be read, or nothing is there. `readIntake` takes
 * one that cannot be read for none, so without this question a save would write a fresh one over it and lose every closed path.
 */
export function unreadableFile(file: string): string | null {
  if (leavesProject(file)) return OUTSIDE;
  const reason = (e: unknown): string => (e instanceof Error && "code" in e && typeof e.code === "string" ? (REASONS[e.code] ?? e.code) : "it cannot be read");
  try {
    fs.lstatSync(file);
  } catch (e) {
    return e instanceof Error && "code" in e && e.code === "ENOENT" ? null : reason(e);
  }
  try {
    if (!fs.statSync(file).isFile()) return "it is not a file";
    fs.accessSync(file, fs.constants.R_OK);
    return null;
  } catch (e) {
    return reason(e);
  }
}
const REASONS: Readonly<Record<string, string>> = {
  EACCES: "dp has no permission to read it",
  EPERM: "dp has no permission to read it",
  ENOENT: "it is a link to a file that is not there",
  ENOTDIR: "a folder above it is a file",
  ELOOP: "it is a link to itself",
};

/**
 * What is wrong with a stored text that is no JSON, without the piece of it that `JSON.parse` quotes: that can be a secret, or a
 * line of another file when the stored one is a link. Instead, the line it is near.
 */
export function notJson(e: unknown, text: string): string {
  const said = e instanceof Error ? e.message : "";
  const at = /at position (\d+)/.exec(said)?.[1];
  // V8 quotes 10 characters on each side of the place; dots stand where the text goes on.
  const [, before, piece = "", after] = /, (\.{3})?"(.*)"(\.{3})? is not valid JSON$/s.exec(said) ?? [];
  const place = at !== undefined ? Number(at) : before ? text.indexOf(piece) + 10 : after ? piece.length - 10 : null;
  return place === null ? "not valid JSON" : `not valid JSON (near line ${text.slice(0, Math.max(place, 0)).split("\n").length})`;
}

/** The intake of a project folder: defaults when there is no file (or none that can be read: ask `unreadableFile`); `errors` when the file is not valid JSON or fails the checks. */
export function readIntake(projectDir: string): { intake: Intake; errors: IntakeError[] } {
  // Not taken for none: what the project has closed is not known then.
  if (leavesProject(intakePath(projectDir))) return { intake: defaultIntake(), errors: [{ path: "", message: `intake.json is not read: ${OUTSIDE}` }] };
  let text: string;
  try {
    text = fs.readFileSync(intakePath(projectDir), "utf-8");
  } catch {
    return { intake: defaultIntake(), errors: [] };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { intake: defaultIntake(), errors: [{ path: "", message: `intake.json is ${notJson(e, text)}` }] };
  }
  return parseIntake(data);
}

/**
 * What `next` loosens compared with `old`: entries of `mustNotOpen` and `scope.exclude` that are no longer there
 * (a changed entry counts as removed: it may open more), a `scope.include` that reads more (emptied, or an entry
 * added or changed while the list had entries), and the caps that grew (the files the scan walks, the bytes it
 * parses, the folder depth, the tokens one pass reads). Adding to the closed lists, removing some include entries
 * while one stays, and lowering caps is tightening, which anyone who may edit the intake can do. Returns plain
 * sentences; empty: nothing is loosened.
 */
export function intakeLoosened(old: Intake, next: Intake): string[] {
  const out: string[] = [];
  for (const [what, a, b] of [
    ["must-not-open", old.mustNotOpen, next.mustNotOpen],
    ["scope.exclude", old.scope.exclude, next.scope.exclude],
  ] as const) {
    const gone = a.filter((g) => !b.includes(g));
    if (gone.length) out.push(`${gone.length === 1 ? "an entry" : `${gone.length} entries`} of ${what} would be removed or changed (${gone.map((g) => `"${g}"`).join(", ")})`);
  }
  // scope.include: an empty list means the whole code root. With entries, only what they match is read, so
  // removing some (while one stays) reads less, and emptying the list or adding or changing an entry reads more.
  const [inA, inB] = [old.scope.include, next.scope.include];
  if (inA.length && !inB.length) out.push("scope.include would be emptied, so the whole code root would be read");
  else if (inA.length) {
    const added = inB.filter((g) => !inA.includes(g));
    if (added.length) out.push(`scope.include would read more (${added.map((g) => `"${g}"`).join(", ")} added or changed)`);
  }
  const caps: [string, number, number][] = [
    ["the number of files scanned", old.settings.maxFiles, next.settings.maxFiles],
    ["the size of a file that is read", old.settings.maxFileBytes, next.settings.maxFileBytes],
    ["the folder depth", old.settings.maxDepth, next.settings.maxDepth],
    ["the tokens one BMO pass reads", old.settings.passBudgetTokens, next.settings.passBudgetTokens],
    ["the files in a step-by-step import", old.settings.stepByStep.files, next.settings.stepByStep.files],
  ];
  for (const [what, a, b] of caps) if (b > a) out.push(`${what} would grow from ${a} to ${b}`);
  return out;
}

/** Why someone without `import.final` may not save an intake that loosens (`intakeLoosened`). */
export const loosenedText = (loosened: readonly string[]): string =>
  `Loosening what the scan and BMO may open needs \`import.final\`: ${loosened.join("; ")}. You can add to those lists and lower the limits; ask someone who holds it for the rest.`;

/** The field errors of an intake in one sentence. One that is a sentence itself follows a colon. */
export const intakeErrorText = (errors: readonly IntakeError[]): string => errors.map((e) => (e.path ? `${e.path}${/^[A-Z]/.test(e.message) ? ":" : ""} ${e.message}` : e.message)).join("; ");

/**
 * Check and write the intake (atomic, stable key order). Throws a `ModelError` listing the field errors, or when the file that
 * is there cannot be read: what it closes is not known then, so it is not written over. A file that can be read and has
 * problems is replaced: that is how a person mends it on the page.
 */
export function writeIntake(projectDir: string, intake: unknown): Intake {
  const { intake: clean, errors } = parseIntake(intake);
  if (errors.length) throw new ModelError(`The intake is not valid: ${intakeErrorText(errors)}`);
  const reason = unreadableFile(intakePath(projectDir));
  if (reason) throw new ModelError(fill(TEXTS.unreadable, { file: "intake.json", reason }));
  atomicWrite(intakePath(projectDir), stableJson(intakeData(clean)));
  return clean;
}
