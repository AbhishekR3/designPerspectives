/**
 * Reference notes (Wave 3): Markdown entries kept beside the model, one file per entry. They are not model data (no
 * drafts, no undo, no units). Per project in `architecture/reference/<slug>.md`, hub-wide in `<hub>/reference/<slug>.md`;
 * a project entry hides a hub entry with the same slug.
 *
 * File format (front matter in the shared grammar, then Markdown):
 *
 *     ---
 *     kind: anti-pattern
 *     tags: [data, modularity]
 *     characteristics: [maintainability]
 *     rules: []
 *     sources: ["Fundamentals of Software Architecture, p. 145"]
 *     check: true
 *     ---
 *
 *     # Entity Trap
 *
 *     ## Summary
 *     ...
 *
 * Unknown front matter keys, `#` lines of the front matter, text before the first `##` and unknown `##` sections are
 * kept and written back in the order they were read, so reading and writing an untouched file gives the same bytes.
 *
 * Like the checklist, the store rescans on every `load()` and never writes while reading. A file it cannot read is
 * listed by `problems()` and never written over; a file that is a link, or a folder that is a link, is refused.
 */

import fs from "node:fs";
import path from "node:path";
import { REFERENCE_KINDS, type ReferenceEntry, type ReferenceEntryInput, type ReferenceKind, type ReferenceScope, type ReferenceSummary, type UnreadableFile } from "../shared/types.js";
import { FrontMatterError, joinFrontMatter, list, parseList, parseScalar, scalar, splitFrontMatter, type FrontMatter } from "./frontMatter.js";
import { ModelError, slugify } from "./modelEdits.js";
import { NotFound } from "./project.js";
import { atomicWrite } from "./util.js";

// ------------------------------------------------------------------ limits and paths

export const REFERENCE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const MAX_ENTRY_CHARS = 100_000;
export const MAX_ENTRIES = 1000;
const MAX_TITLE = 200;
const MAX_LIST = 50;
const MAX_ITEM = 200;
const SUMMARY_CHARS = 300;

/** The reference folder's name inside `architecture/` (and inside a hub). */
export const REFERENCE_DIR = "reference";
/** Whether a file name is a reference note the store reads (`<slug>.md`). */
export const isReferenceFile = (name: string): boolean => name.endsWith(".md") && REFERENCE_SLUG_RE.test(name.slice(0, -3));
/** A project's reference folder. */
export const referencePath = (root: string): string => path.join(root, "architecture", REFERENCE_DIR);
/** A hub's reference folder. */
export const hubReferencePath = (hubDir: string): string => path.join(hubDir, REFERENCE_DIR);

const KEYS = ["kind", "tags", "characteristics", "rules", "sources", "check"] as const;
const SECTION_HEADINGS: Record<string, string> = {
  summary: "Summary",
  signs: "Signs to look for",
  why: "Why it hurts",
  instead: "What to do instead",
  example: "Example",
  notes: "My notes",
};
const SECTION_KEYS = ["summary", "signs", "why", "instead", "example", "notes"] as const;
type SectionKey = (typeof SECTION_KEYS)[number];

// ------------------------------------------------------------------ parse and serialize

function sectionKeyOf(heading: string): { key: SectionKey; whyHeading?: ReferenceEntry["whyHeading"] } | null {
  const h = heading.trim().toLowerCase();
  if (h === "summary") return { key: "summary" };
  if (h === "signs to look for") return { key: "signs" };
  if (h === "why it hurts") return { key: "why", whyHeading: "Why it hurts" };
  if (h === "why it helps") return { key: "why", whyHeading: "Why it helps" };
  if (h === "what to do instead") return { key: "instead" };
  if (h === "example") return { key: "example" };
  if (h === "my notes") return { key: "notes" };
  return null;
}

const trimLines = (lines: string[]): string => {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a]!.trim()) a++;
  while (b > a && !lines[b - 1]!.trim()) b--;
  return lines.slice(a, b).join("\n");
};

/** Split Markdown lines at `#` and `##` headings that are not inside a code fence. */
function headings(lines: string[]): { at: number; level: 1 | 2; text: string }[] {
  const out: { at: number; level: 1 | 2; text: string }[] = [];
  let fence: string | null = null;
  lines.forEach((l, i) => {
    const f = /^ {0,3}(```+|~~~+)/.exec(l);
    if (f) {
      const mark = f[1]![0]!;
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      return;
    }
    if (fence !== null) return;
    if (/^## /.test(l)) out.push({ at: i, level: 2, text: l.slice(3).trim() });
    else if (/^# /.test(l)) out.push({ at: i, level: 1, text: l.slice(2).trim() });
  });
  return out;
}

const emptyEntry = (slug: string): ReferenceEntry => ({
  slug,
  title: "",
  kind: "note",
  tags: [],
  characteristics: [],
  rules: [],
  sources: [],
  check: false,
  intro: "",
  summary: "",
  signs: "",
  why: "",
  whyHeading: "Why it hurts",
  instead: "",
  example: "",
  notes: "",
  extra: [],
  extraMeta: [],
  metaNotes: [],
  scope: "project",
});

/** Read one entry's text. Throws an Error whose message says why it cannot be read. */
export function parseReference(slug: string, text: string): ReferenceEntry {
  let fm: FrontMatter;
  try {
    fm = splitFrontMatter(text);
  } catch (e) {
    throw new Error(e instanceof FrontMatterError ? `${e.message} (line ${e.line})` : (e as Error).message, { cause: e });
  }
  const e = emptyEntry(slug);
  const seenMeta: string[] = [];
  for (const [key, value] of fm.entries) {
    seenMeta.push(key);
    switch (key) {
      case "kind": {
        const k = parseScalar(value);
        if (!(REFERENCE_KINDS as readonly string[]).includes(k)) throw new Error(`"${k || "(none)"}" is not a kind (${REFERENCE_KINDS.join(", ")})`);
        e.kind = k as ReferenceKind;
        break;
      }
      case "tags":
      case "characteristics":
      case "rules":
      case "sources":
        e[key] = value.trim() ? parseList(value) : [];
        break;
      case "check": {
        const v = parseScalar(value);
        if (v !== "true" && v !== "false") throw new Error(`"check" must be true or false, not "${v}"`);
        e.check = v === "true";
        break;
      }
      default:
        e.extraMeta.push([key, value]);
    }
  }
  e.metaNotes = fm.notes;

  const lines = fm.body.replace(/\r\n?/g, "\n").split("\n");
  const hs = headings(lines);
  const t = hs.findIndex((h) => h.level === 1);
  if (t < 0) throw new Error('it has no "# Title" line');
  const first = hs[t]!;
  if (lines.slice(0, first.at).some((l) => l.trim())) throw new Error('there is text between the front matter and the "# Title" line');
  e.title = first.text;
  const rest = hs.slice(t + 1);
  if (rest.some((h) => h.level === 1)) throw new Error('it has more than one "# Title" line');
  const end = (i: number) => (i + 1 < rest.length ? rest[i + 1]!.at : lines.length);
  e.intro = trimLines(lines.slice(first.at + 1, rest[0]?.at ?? lines.length));
  const order: string[] = [];
  const taken = new Set<string>();
  rest.forEach((h, i) => {
    const body = trimLines(lines.slice(h.at + 1, end(i)));
    const k = sectionKeyOf(h.text);
    if (k && !taken.has(k.key)) {
      taken.add(k.key);
      e[k.key] = body;
      if (k.whyHeading) e.whyHeading = k.whyHeading;
      order.push(k.key);
    } else {
      order.push(`x:${e.extra.length}`);
      e.extra.push({ heading: h.text, body });
    }
  });
  e.layout = { meta: seenMeta, sections: order };
  return e;
}

/** An entry as the text of its file. */
export function serializeReference(e: ReferenceEntry): string {
  const value = (k: string): string | null => {
    switch (k) {
      case "kind":
        return scalar(e.kind);
      case "tags":
      case "characteristics":
      case "rules":
      case "sources":
        return list(e[k]);
      case "check":
        return e.check ? "true" : "false";
      default:
        return null;
    }
  };
  const metaOrder = [...(e.layout?.meta ?? [])];
  for (const k of KEYS) if (!metaOrder.includes(k)) metaOrder.push(k);
  for (const [k] of e.extraMeta) if (!metaOrder.includes(k)) metaOrder.push(k);
  const entries: [string, string][] = [];
  for (const k of metaOrder) {
    const known = value(k);
    if (known !== null) entries.push([k, known]);
    else {
      const x = e.extraMeta.find(([name]) => name === k);
      if (x) entries.push([k, x[1]]);
    }
  }
  const out: string[] = [];
  out.push(`# ${e.title}`);
  if (e.intro) out.push("", e.intro);
  const secOrder = [...(e.layout?.sections ?? [])];
  for (const k of SECTION_KEYS) if (!secOrder.includes(k) && e[k]) secOrder.push(k);
  // A new extra section is appended.
  e.extra.forEach((_, i) => {
    if (!secOrder.includes(`x:${i}`)) secOrder.push(`x:${i}`);
  });
  for (const k of secOrder) {
    if (k.startsWith("x:")) {
      const x = e.extra[Number(k.slice(2))];
      if (x) out.push("", `## ${x.heading}`, ...(x.body ? [x.body] : []));
    } else if (k === "why") out.push("", `## ${e.whyHeading}`, ...(e.why ? [e.why] : []));
    else {
      const key = k as SectionKey;
      out.push("", `## ${SECTION_HEADINGS[key]}`, ...(e[key] ? [e[key]] : []));
    }
  }
  return joinFrontMatter(entries, e.metaNotes, `\n${out.join("\n")}\n`);
}

// ------------------------------------------------------------------ input checks

const bad = (m: string): never => {
  throw new ModelError(m);
};

function cleanText(v: unknown, what: string): string {
  if (typeof v !== "string") return bad(`${what} must be text.`);
  return v
    .replace(/\r\n?/g, "\n")
    .replace(/^(\s*\n)+/, "")
    .replace(/\s+$/, "");
}

function cleanList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return bad(`${what} must be a list of text.`);
  const items = (v as string[]).map((x) => x.trim()).filter(Boolean);
  if (items.length > MAX_LIST) bad(`${what} can hold at most ${MAX_LIST} items.`);
  for (const x of items) {
    if (x.length > MAX_ITEM) bad(`An item of ${what} is longer than ${MAX_ITEM} characters.`);
    if (/[\r\n]/.test(x)) bad(`An item of ${what} must be on one line.`);
  }
  return [...new Set(items)];
}

function cleanTitle(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) return bad("An entry needs a title.");
  const t = v.trim();
  if (t.length > MAX_TITLE) bad(`The title can have at most ${MAX_TITLE} characters.`);
  if (/[\r\n]/.test(t)) bad("The title must be on one line.");
  return t;
}

export function cleanSlug(v: unknown): string {
  if (typeof v !== "string" || !REFERENCE_SLUG_RE.test(v))
    return bad("The name of an entry (its slug) is lower case letters, digits and hyphens, and starts with a letter or digit (at most 80 characters).");
  return v;
}

/** `base` with the input's fields applied and checked. */
function applyInput(base: ReferenceEntry, i: ReferenceEntryInput): ReferenceEntry {
  const e: ReferenceEntry = structuredClone(base);
  if (i.title !== undefined) e.title = cleanTitle(i.title);
  if (i.kind !== undefined) {
    if (!(REFERENCE_KINDS as readonly string[]).includes(i.kind)) bad(`"${String(i.kind)}" is not a kind (${REFERENCE_KINDS.join(", ")}).`);
    e.kind = i.kind;
  }
  if (i.tags !== undefined) e.tags = cleanList(i.tags, "tags");
  if (i.characteristics !== undefined) e.characteristics = cleanList(i.characteristics, "characteristics");
  if (i.rules !== undefined) e.rules = cleanList(i.rules, "rules");
  if (i.sources !== undefined) e.sources = cleanList(i.sources, "sources");
  if (i.check !== undefined) {
    if (typeof i.check !== "boolean") bad("check must be true or false.");
    e.check = i.check;
  }
  for (const k of ["intro", ...SECTION_KEYS] as const) if (i[k] !== undefined) e[k] = cleanText(i[k], k);
  if (i.whyHeading !== undefined) {
    if (i.whyHeading !== "Why it hurts" && i.whyHeading !== "Why it helps") bad('whyHeading must be "Why it hurts" or "Why it helps".');
    e.whyHeading = i.whyHeading;
  }
  return e;
}

// ------------------------------------------------------------------ the store

/** What tells that a file changed: time of change (to the nanosecond), of its status, its inode, its size and its kind. */
const stampOf = (st: fs.BigIntStats): string => `${st.mtimeNs}:${st.ctimeNs}:${st.ino}:${st.size}:${st.isSymbolicLink() ? "l" : "f"}`;

interface Slot {
  stamp: string;
  entry: ReferenceEntry | null;
  problem: string | null;
}

export class ReferenceStore {
  private slots = new Map<string, Slot>();
  private folderProblem: string | null = null;
  private tooMany = false;
  private readonly readOnly: boolean;
  /** The folder as a message shows it. */
  readonly shown: string;

  /** `dir`: the folder of entry files. `scope`: whose folder it is. `shown`: the folder as people see it (default `reference`). */
  constructor(
    readonly dir: string,
    readonly scope: ReferenceScope,
    opts: { readOnly?: boolean; shown?: string } = {},
  ) {
    this.readOnly = !!opts.readOnly;
    this.shown = opts.shown ?? (scope === "project" ? "architecture/reference" : "reference");
  }

  /** Rescan the folder (cheap when nothing changed). Never writes. */
  load(): void {
    this.folderProblem = null;
    this.tooMany = false;
    let names: string[];
    try {
      const st = fs.lstatSync(this.dir);
      if (st.isSymbolicLink()) {
        this.folderProblem = `${this.shown} is a link, so dp does not read or write it`;
        this.slots.clear();
        return;
      }
      if (!st.isDirectory()) {
        this.folderProblem = `${this.shown} is not a folder`;
        this.slots.clear();
        return;
      }
      names = fs.readdirSync(this.dir);
    } catch {
      this.slots.clear();
      return;
    }
    const files = names.filter(isReferenceFile).sort();
    if (files.length > MAX_ENTRIES) this.tooMany = true;
    const keep = new Set<string>();
    for (const f of files.slice(0, MAX_ENTRIES)) {
      const slug = f.slice(0, -3);
      keep.add(slug);
      const file = path.join(this.dir, f);
      let st: fs.BigIntStats;
      try {
        st = fs.lstatSync(file, { bigint: true });
      } catch {
        continue;
      }
      const stamp = stampOf(st);
      if (this.slots.get(slug)?.stamp === stamp) continue;
      this.slots.set(slug, this.read(slug, file, st, stamp));
    }
    for (const k of [...this.slots.keys()]) if (!keep.has(k)) this.slots.delete(k);
  }

  private read(slug: string, file: string, st: fs.BigIntStats, stamp: string): Slot {
    if (st.isSymbolicLink()) return { stamp, entry: null, problem: "it is a link, so dp does not read or write it" };
    if (!st.isFile()) return { stamp, entry: null, problem: "it is not a file" };
    if (st.size > BigInt(MAX_ENTRY_CHARS * 4)) return { stamp, entry: null, problem: `it is larger than ${MAX_ENTRY_CHARS} characters` };
    try {
      const text = fs.readFileSync(file, "utf-8");
      if (text.length > MAX_ENTRY_CHARS) return { stamp, entry: null, problem: `it is longer than ${MAX_ENTRY_CHARS} characters` };
      if (/^(<{7}|={7}|>{7})( |$)/m.test(text)) return { stamp, entry: null, problem: "it has git conflict markers" };
      const entry = parseReference(slug, text);
      entry.scope = this.scope;
      return { stamp, entry, problem: null };
    } catch (e) {
      return { stamp, entry: null, problem: (e as Error).message };
    }
  }

  /** The entries that could be read, by slug. */
  list(): ReferenceEntry[] {
    this.load();
    return [...this.slots.values()]
      .map((s) => s.entry)
      .filter((e): e is ReferenceEntry => !!e)
      .map((e) => structuredClone(e))
      .sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));
  }

  /** The files that could not be read (the API shows them; dp does not write over them). */
  problems(): UnreadableFile[] {
    this.load();
    const out: UnreadableFile[] = [];
    if (this.folderProblem) out.push({ file: this.shown, reason: this.folderProblem });
    if (this.tooMany) out.push({ file: this.shown, reason: `it holds more than ${MAX_ENTRIES} entries, so dp reads only the first ${MAX_ENTRIES}` });
    for (const [slug, s] of this.slots) if (s.problem) out.push({ file: `${this.shown}/${slug}.md`, reason: s.problem });
    return out;
  }

  get(slug: string): ReferenceEntry | undefined {
    this.load();
    const e = this.slots.get(slug)?.entry;
    return e ? structuredClone(e) : undefined;
  }

  has(slug: string): boolean {
    this.load();
    return this.slots.has(slug);
  }

  private refuseWrites(): void {
    if (this.readOnly) throw new ModelError("This server is read-only: the reference notes cannot be changed.");
    if (this.folderProblem) throw new ModelError(`${this.shown} could not be used, so dp will not write there: ${this.folderProblem}. Fix or remove it.`);
  }

  private refuseUnreadable(slug: string): void {
    const s = this.slots.get(slug);
    if (s?.problem) throw new ModelError(`${this.shown}/${slug}.md could not be read, so dp will not write over it. Fix or remove the file.`);
  }

  private fileOf(slug: string): string {
    return path.join(this.dir, `${cleanSlug(slug)}.md`);
  }

  private write(e: ReferenceEntry): void {
    const text = serializeReference(e);
    if (text.length > MAX_ENTRY_CHARS) bad(`An entry can have at most ${MAX_ENTRY_CHARS} characters.`);
    // What is written must read back as the same entry: a heading line in a section would otherwise split it.
    let back: ReferenceEntry;
    try {
      back = parseReference(e.slug, text);
    } catch (err) {
      return bad(`The entry cannot be saved: ${(err as Error).message}.`);
    }
    for (const k of ["title", "intro", ...SECTION_KEYS] as const) {
      if (back[k] !== e[k]) bad(`The text of "${k}" has a heading line ("# " or "## ") that would split the entry. Use "###" for headings inside a section.`);
    }
    if (back.extra.length !== e.extra.length) bad('The entry has a heading line ("# " or "## ") that would split it. Use "###" for headings inside a section.');
    const file = this.fileOf(e.slug);
    atomicWrite(file, text);
    // The slot comes from what was written and a fresh stat, so the next change builds on it, never on an older read.
    back.scope = this.scope;
    this.slots.set(e.slug, { stamp: stampOf(fs.lstatSync(file, { bigint: true })), entry: back, problem: null });
  }

  /** A new entry. The slug defaults to the title's. */
  add(input: ReferenceEntryInput): ReferenceEntry {
    this.load();
    this.refuseWrites();
    if (this.slots.size >= MAX_ENTRIES) bad(`A reference folder can hold at most ${MAX_ENTRIES} entries.`);
    const title = cleanTitle(input.title);
    const slug = input.slug !== undefined && input.slug !== "" ? cleanSlug(input.slug) : cleanSlug(slugify(title).slice(0, 80).replace(/-+$/, "") || "note");
    if (this.slots.has(slug) || fs.existsSync(this.fileOf(slug)) || isLink(this.fileOf(slug))) {
      this.refuseUnreadable(slug);
      throw new ModelError(`There is already an entry called "${slug}".`);
    }
    const e = applyInput({ ...emptyEntry(slug), scope: this.scope }, { ...input, title, slug: undefined });
    if (input.kind === undefined) e.kind = "note";
    this.write(e);
    return this.get(slug)!;
  }

  /** The text of an entry's file as it is on disk, or undefined when there is no readable entry of that slug. */
  rawText(slug: string): string | undefined {
    this.load();
    if (!this.slots.get(slug)?.entry) return undefined;
    return fs.readFileSync(this.fileOf(slug), "utf-8");
  }

  /** A new entry from the text of a file (a copy of another folder's entry): the text is kept as it is, with the checks of `add`. */
  addRaw(slug: string, text: string): ReferenceEntry {
    this.load();
    this.refuseWrites();
    if (this.slots.size >= MAX_ENTRIES) bad(`A reference folder can hold at most ${MAX_ENTRIES} entries.`);
    const clean = cleanSlug(slug);
    if (this.slots.has(clean) || fs.existsSync(this.fileOf(clean)) || isLink(this.fileOf(clean))) {
      this.refuseUnreadable(clean);
      throw new ModelError(`There is already an entry called "${clean}".`);
    }
    if (text.length > MAX_ENTRY_CHARS) bad(`An entry can have at most ${MAX_ENTRY_CHARS} characters.`);
    let back: ReferenceEntry;
    try {
      back = parseReference(clean, text);
    } catch (err) {
      return bad(`The entry cannot be copied: ${(err as Error).message}.`);
    }
    const file = this.fileOf(clean);
    atomicWrite(file, text);
    back.scope = this.scope;
    this.slots.set(clean, { stamp: stampOf(fs.lstatSync(file, { bigint: true })), entry: back, problem: null });
    return this.get(clean)!;
  }

  /** Change an entry (the fields given; the slug stays). */
  update(slug: string, input: ReferenceEntryInput): ReferenceEntry {
    this.load();
    this.refuseWrites();
    this.refuseUnreadable(slug);
    const cur = this.slots.get(slug)?.entry;
    if (!cur) throw new NotFound(`There is no entry called "${slug}" here.`);
    if (input.slug !== undefined && input.slug !== slug) bad("The name of an entry (its slug) cannot be changed. Make a new entry and delete this one.");
    this.write(applyInput(cur, { ...input, slug: undefined }));
    return this.get(slug)!;
  }

  remove(slug: string): void {
    this.load();
    this.refuseWrites();
    this.refuseUnreadable(slug);
    if (!this.slots.get(slug)?.entry) throw new NotFound(`There is no entry called "${slug}" here.`);
    fs.rmSync(this.fileOf(slug));
    this.slots.delete(slug);
  }

  /** Add the starters whose slug is not here yet. Returns how many were added. */
  addStarters(starters: readonly ReferenceEntryInput[]): number {
    this.load();
    this.refuseWrites();
    const fresh = starters.filter((s) => s.slug && !this.slots.has(s.slug) && !isLink(this.fileOf(s.slug)));
    if (this.slots.size + fresh.length > MAX_ENTRIES) bad(`A reference folder can hold at most ${MAX_ENTRIES} entries.`);
    for (const s of fresh) this.write(applyInput({ ...emptyEntry(s.slug!), scope: this.scope, kind: s.kind ?? "note" }, { ...s, slug: undefined }));
    return fresh.length;
  }

  /** How many of these starters are here. */
  countStarters(starters: readonly ReferenceEntryInput[]): number {
    this.load();
    return starters.filter((s) => s.slug && this.slots.get(s.slug)?.entry).length;
  }
}

function isLink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ merged view

/** The project's entries with the hub's. A project entry wins over a hub entry of the same slug; the hub's is kept, flagged `overridden`. */
export function mergedList(project: ReferenceStore, hub: ReferenceStore | null): ReferenceEntry[] {
  const mine = project.list();
  const theirs = hub ? hub.list() : [];
  const mineSlugs = new Set(mine.map((e) => e.slug));
  const hubSlugs = new Set(theirs.map((e) => e.slug));
  return [...mine.map((e) => (hubSlugs.has(e.slug) ? { ...e, overridesHub: true } : e)), ...theirs.map((e) => (mineSlugs.has(e.slug) ? { ...e, overridden: true } : e))];
}

/** The entry a person reads: the project's, else the hub's. */
export function mergedGet(slug: string, project: ReferenceStore, hub: ReferenceStore | null, scope?: "project" | "hub"): ReferenceEntry | undefined {
  if (scope === "hub") return hub?.get(slug);
  if (scope === "project") return project.get(slug);
  const mine = project.get(slug);
  const entry = mine ?? hub?.get(slug);
  if (!entry) return undefined;
  if (mine && hub?.has(slug)) entry.overridesHub = true;
  return entry;
}

/** An entry without its sections, for lists. */
export function referenceSummary(e: ReferenceEntry): ReferenceSummary {
  const s: ReferenceSummary = {
    slug: e.slug,
    title: e.title,
    kind: e.kind,
    tags: e.tags,
    characteristics: e.characteristics,
    rules: e.rules,
    sources: e.sources,
    check: e.check,
    summary: e.summary.length > SUMMARY_CHARS ? `${e.summary.slice(0, SUMMARY_CHARS - 1).trimEnd()}…` : e.summary,
    scope: e.scope,
  };
  if (e.overridesHub) s.overridesHub = true;
  if (e.overridden) s.overridden = true;
  return s;
}
