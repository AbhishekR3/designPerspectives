/**
 * BMO's fixed commands (Wave 2b, COD-10): `find`, `help`, `show`, `notes` and `decisions about`. Each is a pure function of the model,
 * its decisions, notes, sticky notes, comment threads, the project's roles, the reference notes, the help corpus and the arguments: no file or network access
 * here (the context pack `show` prints is a callback the caller supplies), no LLM, and the same input gives the same bytes. The result
 * is class "computed" and carries no BMO label, because nothing was proposed.
 *
 * - `parseCommand(line)` tells a command from free text. Free text is run as `find` with `searchedInstead` set, so the chat can say
 *   "Searched; no LLM is on."
 * - `find` also shows what is in files (Wave 14b). That search reads the code folder and takes a while, so the caller makes it first
 *   (`findQueryOf`, retrieval/inFiles.ts) and gives it as `files`; the hits in the model stay as they are, and the files come after them.
 * - An object or diagram argument is resolved by ID, then by exact name (case ignored), then as a diagram key; an argument that
 *   several objects match lists the candidates and does nothing else.
 * - The visibility rule takes hidden objects out of every result. For a role with a "Cannot see" list (Wave 19) the model given is without
 *   them already, and a comment thread about something that is not in it says so in fixed words (REC-01: comments are visible to everyone who
 *   can open the project): hidden, deleted and only in a draft read alike.
 */

import path from "node:path";
import { diagramList, relLabel } from "../core/diagrams.js";
import { decisionsAbout } from "../core/decisions.js";
import { buildIndex, NOTES_KEY, type Index } from "../core/modelEdits.js";
import { notesOf } from "../core/notesList.js";
import type { Workspace } from "../core/workspace.js";
import { buildIndex as buildWordIndex, search, tokenize } from "../core/wordIndex.js";
import { helpExcerpt } from "../shared/helpText.js";
import { HIDDEN_TARGET } from "../shared/hidingWords.js";
import { effectivePermissions, PERMISSION_INFO, type RoleDef } from "../shared/permissions.js";
import { trimTrailingNewlines } from "../shared/text.js";
import {
  CODE_SEARCH_QUERY_MAX,
  FIND_KINDS,
  type BmoCommandLine,
  type BmoCommandResult,
  type BmoFindHit,
  type CodeSearchMatch,
  type CodeSearchResult,
  type CommentThread,
  type Decision,
  type FindFile,
  type FindCounts,
  type FindFiles,
  type FindKind,
  type ReferenceEntry,
} from "../shared/types.js";
import { NO_HIDDEN, type VisibilityRule } from "./contextPack.js";
import { behindName, masked } from "./dataBlocks.js";
import type { HelpSection } from "./help.js";
import { searchHelp } from "./help.js";

// ------------------------------------------------------------------ parsing

export const COMMANDS = ["find", "help", "show", "notes", "decisions", "where"] as const;
export type CommandName = (typeof COMMANDS)[number];

export type ParsedCommand = { cmd: CommandName; args: string } | { freeText: string };

/**
 * One name as code spells it: letters, digits, underscore, dollar and hyphen, with a dot, `::` or `#` between parts (`parseOrder`,
 * `Orders.create`, `Order::save`, `Order#total`). No space, so a sentence is not one. The parts and the separators use different
 * characters, so the test is linear in the length of the text.
 */
export const nameToken = (text: string): boolean => /^[\p{L}\p{N}_$-]+(?:(?:\.|::|#)[\p{L}\p{N}_$-]+)*$/u.test(text);

/**
 * A line that starts with a command word, with or without a leading `/` ("find payments", "/find payments"), is that command;
 * `decisions` is one only with `about` ("decisions on caching" is free text), and `where` only with exactly one name-like token
 * after it (`nameToken`: "where parseOrder", not "where parse order" or "where is the payments code?"). Anything else is free text. The chat sends a
 * line here with an LLM on only when it starts with `/`, so a question such as "Show me which containers..." reaches the LLM.
 */
export function parseCommand(line: string): ParsedCommand {
  const text = line.trim().replace(/\s+/g, " ");
  const m = /^\/?(\S+)(?: (.*))?$/.exec(text);
  const word = m?.[1]?.toLowerCase();
  if (m && word && (COMMANDS as readonly string[]).includes(word)) {
    const args = (m[2] ?? "").trim();
    if (word === "decisions" && !/^about(?: |$)/i.test(args)) return { freeText: text };
    if (word === "where" && !nameToken(args)) return { freeText: text };
    // "notes" and "help" alone are commands; a sentence that merely starts with "find" ("find out why...") is still a find.
    return { cmd: word as CommandName, args };
  }
  return { freeText: text };
}

// ------------------------------------------------------------------ input

export interface CommandContext {
  workspace: Workspace;
  decisions: readonly Decision[];
  comments: readonly CommentThread[];
  roles: readonly RoleDef[];
  corpus: readonly HelpSection[];
  /** The reference notes a person reads here: the project's, then (in a hub) the hub's (`mergedList`); default none. A hub entry
   *  that a project entry of the same slug hides is left out. */
  reference?: readonly ReferenceEntry[];
  /** What a person may not see; default: nothing hidden. */
  hidden?: VisibilityRule;
  /** `find` for a coding agent, whose answer goes to an LLM: a comment does not say who wrote it, and a text is masked before a piece of it is cut out. */
  forAgent?: boolean;
  /** What `show` prints for an object or diagram (the context pack, Markdown); without it `show` says it is not available here. */
  show?: (target: ResolvedTarget) => string;
  /** `where`: the code search of the version shown (no LLM, no prompt); `problem` says in words why no file may be searched. Without it `where` says it is not available here. */
  search?: (name: string) => CodeSearchResult | { problem: string };
  /** `find`: what was found in files for this very line (`findQueryOf`), searched before the command runs, since that takes a while (retrieval/inFiles.ts). */
  files?: FindFiles;
}

export interface ResolvedTarget {
  type: "element" | "relationship" | "diagram";
  id: string;
  name: string;
  /** An element's kind (person, softwareSystem, container, component); "relationship" for a line; the level for a diagram. */
  kind: string;
}

export type Resolution = { target: ResolvedTarget } | { ambiguous: ResolvedTarget[] } | { none: true };

const LIMIT = 20;
const SNIPPET = 140;

// ------------------------------------------------------------------ resolving an object or diagram

function candidates(ws: Workspace, hidden: VisibilityRule): ResolvedTarget[] {
  const idx = buildIndex(ws);
  const out: ResolvedTarget[] = [];
  for (const [id, el] of idx.elements) if (!hidden.ids.has(id)) out.push({ type: "element", id, name: el.name, kind: idx.kindOf(id) });
  for (const [id, rel] of idx.relationships) {
    if (hidden.ids.has(id) || hidden.ids.has(rel.sourceId) || hidden.ids.has(rel.destinationId)) continue;
    out.push({ type: "relationship", id, name: relLabel(idx, id), kind: "relationship" });
  }
  for (const d of diagramList(ws)) out.push({ type: "diagram", id: d.key, name: d.title, kind: d.level });
  return out;
}

/** An element, relationship or diagram from what a person typed: ID (or diagram key) first, then the exact name with case ignored. */
export function resolveTarget(ws: Workspace, arg: string, hidden: VisibilityRule = NO_HIDDEN): Resolution {
  const text = arg.trim();
  if (!text) return { none: true };
  const all = candidates(ws, hidden);
  const byId = all.filter((c) => c.id === text);
  if (byId.length === 1) return { target: byId[0]! };
  if (byId.length > 1) return { ambiguous: byId };
  const lower = text.toLowerCase();
  const byName = all.filter((c) => c.name.toLowerCase() === lower);
  if (byName.length === 1) return { target: byName[0]! };
  if (byName.length > 1) return { ambiguous: byName };
  return { none: true };
}

// ------------------------------------------------------------------ small helpers

const oneLine = (t: string): string => t.replace(/\s+/g, " ").trim();
const cut = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** The first line of the text that holds a query word (else its first line), cut to a short length. */
function snippetOf(text: string, words: readonly string[]): string {
  const lines = text.split("\n").filter((l) => l.trim());
  const hit = lines.find((l) => tokenize(l).some((t) => words.includes(t))) ?? lines[0] ?? "";
  return cut(oneLine(hit), SNIPPET);
}

/** The text of a hit as an agent may have it. Of a part or a relationship it is a description or a note, so a line of it can be nothing but the secret that the name speaks of. */
function bodyForAgent({ kind, title }: Pick<BmoFindHit, "kind" | "title">, body: string): string {
  const text = masked(body);
  return kind === "element" || kind === "relationship" ? text.replace(/.+/g, (line) => behindName(title, line)) : text;
}

/** The same for a section of dp's own docs, as plain text: no Markdown, and an image by its words. */
const docSnippet = (file: string, text: string, words: readonly string[]): string => helpExcerpt(file, text, (p) => tokenize(p).some((t) => words.includes(t)), SNIPPET);

export const isFindKind = (v: string): v is FindKind => (FIND_KINDS as readonly string[]).includes(v);

const lines = (texts: string[]): BmoCommandLine[] => texts.map((text) => ({ text }));

const result = (command: BmoCommandResult["command"], query: string, found: boolean, ls: BmoCommandLine[], hits: BmoFindHit[] = [], searchedInstead = false): BmoCommandResult => ({
  command,
  query,
  class: "computed",
  searchedInstead,
  found,
  lines: ls,
  hits,
});

const USAGE = [
  "Commands that need no LLM:",
  "find <words>: search names, descriptions, notes, sticky notes, decisions, comments, roles, reference notes and dP's docs, then the files of the code folder and the attached files",
  "help <words>: search dP's own docs",
  "show <object>: what dp context prints for it",
  "notes [object or diagram]: its notes, sticky notes and comment threads",
  "decisions about <object>: the decisions that name it",
  "where <name>: the files of the code that hold a function, class or other name, with the lines (one name, no spaces)",
  "With an LLM on, start a command with / (/find payments) so the line is not sent to the LLM.",
];

/** What a comment thread is about: `known` when the model has it. For a role with a list nothing else is said of one that it does not have, its ID neither. */
const aboutText = (t: CommentThread, hidden: VisibilityRule, known: string | undefined): string =>
  hidden.role ? (known ?? HIDDEN_TARGET) : hidden.ids.has(t.target.id) ? "a hidden element" : (known ?? t.target.id);

// ------------------------------------------------------------------ find

/** Everything the search covers, as one ranked list (at most `limit`), and how many there are of each kind. `kinds`: only these, each with the score it has among all. */
export function findAll(c: CommandContext, query: string, limit = LIMIT, kinds: ReadonlySet<FindKind> | null = null): { hits: BmoFindHit[]; counts: FindCounts } {
  const hidden = c.hidden ?? NO_HIDDEN;
  const ws = c.workspace;
  const idx = buildIndex(ws);
  const notes = notesOf(ws);
  const docs: { id: string; fields: { name: string; text: string; weight?: number }[] }[] = [];
  const info = new Map<string, Omit<BmoFindHit, "score">>();
  const add = (kind: FindKind, id: string, title: string, fields: { name: string; text: string; weight?: number }[], hit: Partial<BmoFindHit> = {}) => {
    const key = `${kind}:${id}`;
    docs.push({ id: key, fields: [{ name: "title", text: title, weight: 3 }, ...fields] });
    info.set(key, { kind, id, title, snippet: "", ...hit });
  };
  const text = new Map<string, string>();
  const body = (kind: FindKind, id: string, parts: string[]) => text.set(`${kind}:${id}`, parts.filter(Boolean).join("\n"));

  for (const [id, el] of idx.elements) {
    if (hidden.ids.has(id)) continue;
    const kind = idx.kindOf(id);
    const note = el.properties?.[NOTES_KEY] ?? "";
    const tech = (el as { technology?: string }).technology ?? "";
    add(
      "element",
      id,
      el.name,
      [
        { name: "id", text: id },
        { name: "description", text: el.description ?? "" },
        { name: "technology", text: tech },
        { name: "notes", text: note },
      ],
      {
        target: { to: "object", id, name: el.name, kind },
      },
    );
    body("element", id, [el.description ?? "", note, tech]);
  }
  for (const [id, rel] of idx.relationships) {
    if (hidden.ids.has(id) || hidden.ids.has(rel.sourceId) || hidden.ids.has(rel.destinationId)) continue;
    const label = relLabel(idx, id);
    const note = rel.properties?.[NOTES_KEY] ?? "";
    const tech = (rel as { technology?: string }).technology ?? "";
    add(
      "relationship",
      id,
      label,
      [
        { name: "id", text: id },
        { name: "description", text: rel.description ?? "" },
        { name: "technology", text: tech },
        { name: "notes", text: note },
      ],
      {
        target: { to: "object", id, name: label, kind: "relationship" },
      },
    );
    body("relationship", id, [rel.description ?? "", note, tech]);
  }
  for (const n of notes.stickies) {
    if (n.sticky.on && hidden.ids.has(n.sticky.on)) continue;
    const title = `Sticky note on ${n.title}${n.onName ? `, stuck to ${n.onName}` : ""}`;
    add("sticky", n.sticky.id, title, [{ name: "text", text: n.sticky.text }], { target: { to: "sticky", id: n.sticky.id, diagram: n.diagram } });
    body("sticky", n.sticky.id, [n.sticky.text]);
  }
  for (const d of c.decisions) {
    if (d.error || d.affects.some((a) => hidden.ids.has(a))) continue;
    const fields = [d.context, d.decision, d.consequences, d.compliance ?? "", ...(d.links ?? []).map((l) => `${l.title} ${l.note}`), d.tags.join(" "), d.id];
    add("decision", d.id, `Decision ${d.id}: ${d.title}`, [{ name: "text", text: fields.join("\n") }], { target: { to: "decision", id: d.id, title: d.title } });
    body("decision", d.id, [d.decision, d.context, d.consequences]);
  }
  for (const t of c.comments) {
    const about = aboutText(t, hidden, nameOfTarget(idx, ws, t));
    const all = [t.text, ...t.replies.map((r) => r.text)].join("\n");
    add(
      "comment",
      t.id,
      `${t.kind}${c.forAgent ? "" : ` by ${t.author}`} about ${about}`,
      [
        { name: "text", text: all },
        { name: "status", text: t.status },
      ],
      { target: { to: "comment", id: t.id } },
    );
    body("comment", t.id, [all]);
  }
  for (const r of c.roles) {
    const held = effectivePermissions(r); // what the role really gives
    const perms = held.map((p) => PERMISSION_INFO.find((i) => i.name === p)?.text ?? p);
    add("role", r.id, `Role ${r.name}`, [
      { name: "id", text: r.id },
      { name: "permissions", text: `${held.join(" ")}\n${perms.join("\n")}` },
    ]);
    body("role", r.id, [`Can: ${held.join(", ")}`, ...perms]);
  }
  const slugs = new Set<string>();
  for (const e of c.reference ?? []) {
    if (e.overridden || slugs.has(e.slug)) continue; // the project's entry of the same slug is the one people read
    slugs.add(e.slug);
    const sections = [e.intro, e.summary, e.signs, e.why, e.instead, e.example, e.notes, ...e.extra.map((x) => `${x.heading}\n${x.body}`)];
    add("reference", e.slug, e.title, [
      { name: "id", text: e.slug },
      { name: "labels", text: [e.kind, ...e.tags, ...e.characteristics, ...e.sources].join("\n") },
      { name: "text", text: sections.filter(Boolean).join("\n") },
    ]);
    body("reference", e.slug, [e.summary, e.intro, e.signs, e.why, e.instead, e.notes]);
  }
  for (const s of c.corpus) {
    add("doc", s.id, s.heading, [{ name: "text", text: s.text }]);
    body("doc", s.id, [s.text]);
  }

  const words = [...new Set(tokenize(query))].sort();
  const hits = search(buildWordIndex(docs, new Set(words)), query);
  const out = hits.map((h) => ({ ...info.get(h.id)!, key: h.id, score: h.score })).filter((h) => kinds?.has(h.kind) ?? true);
  out.sort((a, b) => b.score - a.score || FIND_KINDS.indexOf(a.kind) - FIND_KINDS.indexOf(b.kind) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const counts: FindCounts = {};
  for (const { kind } of out) counts[kind] = (counts[kind] ?? 0) + 1;
  // Only for what is shown: a section of the docs is read as Markdown for its excerpt.
  const docFiles = new Map(c.corpus.map((s) => [s.id, s.file]));
  const shown = out.slice(0, limit).map(({ key, ...hit }) => {
    const body = text.get(key) ?? "";
    return { ...hit, snippet: hit.kind === "doc" ? docSnippet(docFiles.get(hit.id) ?? "", body, words) : snippetOf(c.forAgent ? bodyForAgent(hit, body) : body, words) } as BmoFindHit;
  });
  return { hits: shown, counts };
}

function nameOfTarget(idx: Index, ws: Workspace, t: CommentThread): string | undefined {
  if (t.target.type === "element") return idx.elements.get(t.target.id)?.name;
  if (t.target.type === "relationship") return idx.relationships.has(t.target.id) ? relLabel(idx, t.target.id) : undefined;
  return diagramList(ws).find((d) => d.key === t.target.id)?.title;
}

function hitLine(h: BmoFindHit): BmoCommandLine {
  const label = h.kind === "doc" ? `doc ${h.id}` : h.kind === "reference" ? `reference ${h.id}` : h.kind;
  const text = `${label}: ${h.title}${h.snippet ? ` — ${h.snippet}` : ""}`;
  return h.target ? { text, chip: { label: h.title, target: h.target } } : { text };
}

/** A file by its best line, which is where its chip opens it; one found by its name alone by what kind of file it is. */
function fileLine(f: FindFile): BmoCommandLine {
  const title = f.title ? ` (${cut(oneLine(f.title), SNIPPET)})` : "";
  const at = f.line === undefined ? title : `, line ${f.line}${title} — ${f.text}`;
  const name = oneLine(f.name);
  if (f.hash === undefined) {
    const line = f.line ?? 1;
    return { text: `${name}${at}`, chip: { label: `${path.posix.basename(name)}:${line}`, target: { to: "file", path: f.name, from: line, to_: line } } };
  }
  const lineIn = f.line === undefined ? {} : { from: f.line, to_: f.line };
  return { text: `attached file ${name}${at}`, chip: { label: name, target: { to: "attachment", name: f.name, hash: f.hash, ...lineIn } } };
}

/** What was found in files, under a heading of its own; what cut the search or stopped it is said whether or not anything was found. */
function fileLines(f: FindFiles | undefined): BmoCommandLine[] {
  if (!f) return [];
  const notes = [f.problem, f.cut].filter((t): t is string => !!t);
  if (!f.files.length && !notes.length) return [];
  return [{ text: "In files", head: true }, ...f.files.map(fileLine), ...notes.map((text) => ({ text, note: true as const }))];
}

function runFind(c: CommandContext, query: string, searchedInstead: boolean): BmoCommandResult {
  if (!tokenize(query).length) return result("find", query, false, lines(["Say what to find: find <words>."]), [], searchedInstead);
  const { hits } = findAll(c, query);
  const inFiles = fileLines(c.files);
  const found = hits.length > 0 || !!c.files?.files.length;
  const none = found ? "Nothing in the model, its records and dP's docs has these words." : `Nothing found for "${query}".`;
  const all = [...(hits.length ? hits.map(hitLine) : lines([none])), ...inFiles];
  return { ...result("find", query, found, all, hits, searchedInstead), ...(c.files ? { files: c.files } : {}) };
}

/** What a chat line searches files for: the words of a `find`, or a line that is no command. Null for any other command. */
export function findQueryOf(line: string): string | null {
  if (!line.trim()) return null;
  const p = parseCommand(line);
  if ("freeText" in p) return p.freeText;
  return p.cmd === "find" ? p.args : null;
}

// ------------------------------------------------------------------ help

export function runHelp(c: Pick<CommandContext, "corpus">, query: string): BmoCommandResult {
  if (!tokenize(query).length) return result("help", query, false, lines(["Say what to look up: help <words>."]));
  const words = [...new Set(tokenize(query))];
  const hits: BmoFindHit[] = searchHelp([...c.corpus], query, 10).map((h) => ({
    kind: "doc",
    id: h.section.id,
    title: h.section.heading,
    snippet: docSnippet(h.section.file, h.section.text, words),
    score: h.score,
  }));
  if (!hits.length) return result("help", query, false, lines([`No section of dP's docs matches "${query}".`]));
  return result("help", query, true, hits.map(hitLine), hits);
}

// ------------------------------------------------------------------ show, notes, decisions about

const chipOf = (t: ResolvedTarget): BmoCommandLine["chip"] | undefined => (t.type === "diagram" ? undefined : { label: t.name, target: { to: "object", id: t.id, name: t.name, kind: t.kind } });

function unresolved(command: BmoCommandResult["command"], query: string, r: Exclude<Resolution, { target: unknown }>): BmoCommandResult {
  if ("ambiguous" in r) {
    const ls: BmoCommandLine[] = [{ text: `"${query}" matches more than one object. Say which, by its ID:` }];
    for (const t of r.ambiguous) {
      const chip = chipOf(t);
      ls.push({ text: `${t.id}: ${t.name} (${t.kind})`, ...(chip ? { chip } : {}) });
    }
    return result(command, query, false, ls);
  }
  return result(command, query, false, lines([`No element, relationship or diagram "${query}" (an ID, an exact name or a diagram key).`]));
}

function runShow(c: CommandContext, query: string): BmoCommandResult {
  if (!query) return result("show", query, false, lines(["Say what to show: show <object>."]));
  const r = resolveTarget(c.workspace, query, c.hidden);
  if (!("target" in r)) return unresolved("show", query, r);
  if (!c.show) return result("show", query, false, lines(["show is not available here."]));
  const chip = chipOf(r.target);
  const text = trimTrailingNewlines(c.show(r.target));
  return result("show", query, true, [{ text: `${r.target.kind} ${r.target.name} (${r.target.id})`, ...(chip ? { chip } : {}) }, ...lines(text.split("\n"))]);
}

const threadLines = (t: CommentThread, extra = ""): BmoCommandLine[] => [
  {
    text: `${t.kind} by ${t.author} (${t.status})${extra}: ${cut(oneLine(t.text), 200)}${t.replies.length ? ` [${t.replies.length} ${t.replies.length === 1 ? "reply" : "replies"}]` : ""}`,
    chip: { label: `${t.kind} by ${t.author}`, target: { to: "comment", id: t.id } },
  },
  ...t.replies.map((r) => ({ text: `  reply by ${r.author}: ${cut(oneLine(r.text), 200)}` })),
];

function runNotes(c: CommandContext, query: string): BmoCommandResult {
  const hidden = c.hidden ?? NO_HIDDEN;
  const all = notesOf(c.workspace);
  const visibleStickies = all.stickies.filter((s) => !(s.sticky.on && hidden.ids.has(s.sticky.on)));
  const out: BmoCommandLine[] = [];
  const stickyLine = (s: (typeof all.stickies)[number], withDiagram: boolean): BmoCommandLine => ({
    text: `sticky note ${s.sticky.id}${withDiagram ? ` on ${s.title}` : ""}${s.onName ? `, stuck to ${s.onName}` : ""}: ${cut(oneLine(s.sticky.text), 200)}`,
    chip: { label: `Sticky note on ${s.title}`, target: { to: "sticky", id: s.sticky.id, diagram: s.diagram } },
  });
  let target: ResolvedTarget | null = null;
  let threads: CommentThread[];
  let objectNotes: typeof all.objects;
  let stickies: typeof visibleStickies;
  if (query) {
    const r = resolveTarget(c.workspace, query, hidden);
    if (!("target" in r)) return unresolved("notes", query, r);
    target = r.target;
    const t = r.target;
    objectNotes = t.type === "diagram" ? [] : all.objects.filter((o) => o.id === t.id);
    stickies = visibleStickies.filter((s) => (t.type === "diagram" ? s.diagram === t.id : s.sticky.on === t.id));
    threads = c.comments.filter((th) => th.target.id === t.id);
  } else {
    // A relationship's note goes with its line: hidden when the line, its source or its destination is hidden (as in find).
    const idx = buildIndex(c.workspace);
    const lineHidden = (id: string) => {
      const rel = idx.relationships.get(id);
      return !!rel && (hidden.ids.has(rel.sourceId) || hidden.ids.has(rel.destinationId));
    };
    objectNotes = all.objects.filter((o) => !hidden.ids.has(o.id) && !lineHidden(o.id));
    stickies = visibleStickies;
    threads = [...c.comments];
  }
  if (target) {
    const chip = chipOf(target);
    out.push({ text: `Notes on ${target.kind} ${target.name} (${target.id})`, ...(chip ? { chip } : {}) });
  } else out.push({ text: "Notes in this model" });
  for (const o of objectNotes) {
    out.push({
      text: `object note on ${o.name}: ${cut(oneLine(o.text), 200)}`,
      chip: { label: o.name, target: { to: "object", id: o.id, name: o.name, kind: o.kind } },
    });
  }
  for (const s of stickies) out.push(stickyLine(s, !target || target.type !== "diagram"));
  const order = (a: CommentThread, b: CommentThread) => (a.status === b.status ? (a.id < b.id ? -1 : 1) : a.status === "open" ? -1 : 1);
  const idx = hidden.role ? buildIndex(c.workspace) : null;
  for (const th of [...threads].sort(order)) {
    const known = idx && nameOfTarget(idx, c.workspace, th) === undefined ? undefined : th.target.id;
    out.push(...threadLines(th, !target || hidden.ids.has(th.target.id) ? ` about ${aboutText(th, hidden, known)}` : ""));
  }
  const found = out.length > 1;
  if (!found) out.push({ text: "No notes, sticky notes or comment threads." });
  return result("notes", query, found, out);
}

function runDecisions(c: CommandContext, args: string): BmoCommandResult {
  const m = /^about(?: (.*))?$/i.exec(args.trim());
  if (!m) return result("decisions", args, false, lines(["Use: decisions about <object>."]));
  const query = (m[1] ?? "").trim();
  if (!query) return result("decisions", query, false, lines(["Say which object: decisions about <object>."]));
  const r = resolveTarget(c.workspace, query, c.hidden);
  if (!("target" in r)) return unresolved("decisions", query, r);
  const t = r.target;
  if (t.type === "diagram") return result("decisions", query, false, lines(["Decisions name elements and relationships, not diagrams: use an element or relationship."]));
  const hidden = c.hidden ?? NO_HIDDEN;
  const decs = decisionsAbout([...c.decisions], t.id).filter((d) => !d.error && !d.affects.some((a) => hidden.ids.has(a)));
  const head: BmoCommandLine = { text: `Decisions about ${t.kind} ${t.name} (${t.id})`, chip: chipOf(t)! };
  if (!decs.length) return result("decisions", query, false, [head, { text: "No decision names it." }]);
  const ls = decs.map((d) => ({
    text: `${d.id} ${d.title} (${d.status}, ${d.date})`,
    chip: { label: `Decision ${d.id}`, target: { to: "decision" as const, id: d.id, title: d.title } },
  }));
  return result("decisions", query, true, [head, ...ls]);
}

// ------------------------------------------------------------------ where

const MATCH_WORDS = { whole: "whole name", style: "other naming style", part: "part of a longer name" } satisfies Record<CodeSearchMatch, string>;

function runWhere(c: CommandContext, name: string): BmoCommandResult {
  if (name.length > CODE_SEARCH_QUERY_MAX) {
    return result("where", name.slice(0, 40), false, lines([`A code search can be at most ${CODE_SEARCH_QUERY_MAX} characters; this name has ${name.length}.`]));
  }
  if (!c.search) return result("where", name, false, lines(["where is not available here."]));
  const r = c.search(name);
  if ("problem" in r) return result("where", name, false, lines([`The code cannot be searched: ${r.problem}`]));
  const out: BmoCommandLine[] = [];
  for (const f of r.files) {
    const first = f.lines[0]?.line ?? 1;
    out.push({
      text: `${f.path}: ${f.hits} ${f.hits === 1 ? "line" : "lines"}, ${MATCH_WORDS[f.match]}${f.def ? ", looks like a definition" : ""}`,
      chip: { label: f.path, target: { to: "file", path: f.path, from: first, to_: first } },
    });
    for (const l of f.lines) out.push({ text: `  ${l.line}: ${l.text}` });
  }
  if (!r.files.length) out.push({ text: `No file of the code holds "${r.query}".` });
  if (r.more) out.push({ text: "More files match; this shows the best ones." });
  if (r.cut) out.push({ text: r.cut });
  return { ...result("where", name, r.files.length > 0, out), code: r };
}

// ------------------------------------------------------------------ run

/** Run a parsed command. Free text is run as `find` and says so (`searchedInstead`). */
export function runCommand(p: ParsedCommand, c: CommandContext): BmoCommandResult {
  if ("freeText" in p) return runFind(c, p.freeText, true);
  switch (p.cmd) {
    case "find":
      return runFind(c, p.args, false);
    case "help":
      return runHelp(c, p.args);
    case "show":
      return runShow(c, p.args);
    case "notes":
      return runNotes(c, p.args);
    case "decisions":
      return runDecisions(c, p.args);
    case "where":
      return runWhere(c, p.args);
    default: {
      const never: never = p.cmd; // a new command must be run here
      return never;
    }
  }
}

/** The line a person typed, parsed and run. An empty line shows the list of commands. */
export function runLine(line: string, c: CommandContext): BmoCommandResult {
  if (!line.trim()) return result("usage", "", false, lines(USAGE));
  return runCommand(parseCommand(line), c);
}
