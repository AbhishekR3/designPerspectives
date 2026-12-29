/**
 * Decision records (REC-04): one Markdown file per decision in `<model folder>/decisions/`,
 * named `NNNN-slug.md`. The number is the decision's ID; the file keeps its name when the title
 * changes. Other files in the folder (a README) are ignored.
 *
 *   ---
 *   status: accepted                      proposed | accepted | rejected | deprecated | superseded
 *   kind: conditional                     choice | conditional | deferred | time-boxed | policy | reversal
 *   date: 2026-11-15
 *   deciders: [Platform team, "Smith, J."]
 *   affects: [internet-banking-system, database]   element and relationship IDs
 *   supersedes: [0003]                    superseded-by is kept in step (see `syncSupersedes`)
 *   proposed-by: alice                    who filed a proposed decision (set by the server only)
 *   tags: [data]
 *   assumptions: [k-0123456789]           checklist item IDs the decision rests on
 *   # why the review date                 `#` lines and blank lines are kept and written back
 *   review-by: 2027-05-01                 also decide-by (deferred), expires (time-boxed),
 *                                         applies-to (policy)
 *   impacts: [Scalability:+1]             stars each characteristic should move (MOD-14); written last
 *   ---
 *
 *   # Title
 *
 *   ## Context / ## Decision / ## Consequences      free Markdown
 *   ## Alternatives
 *   ### Kafka
 *   - Why not now: nobody can run it
 *   - Would choose if:
 *     - we had a platform team
 *   ## Compliance                          free Markdown: how the decision is checked
 *   ## Links
 *   - [Postgres docs](https://www.postgresql.org/docs/) — the isolation levels
 *   - [Schema](code:db/schema.sql#L10-L20)
 *   - [Workshop notes](local:~/specs/design.pdf) — on the reader's own computer
 *   ## Attachments
 *   - [whiteboard.png](attachment:<64 hex digits>) — png, 48213 bytes, Alice, 2026-12-19T10:00:00.000Z
 *   - [design.pdf](local:~/specs/design.pdf) — Alice, 2026-12-19T10:00:00.000Z
 *   ## Revisit triggers
 *   - [ ] We have a platform team (→ Kafka)
 *
 * Sections are written in that order: Context, Decision, Alternatives, Consequences, Compliance,
 * Links, Attachments, Revisit triggers, then the others. A link line is `- [title](target)`, optionally followed by
 * " — note" (an em dash with a space each side; no other separator). A web target is http or https;
 * `code:` names a file under the code root (never absolute, `..` or hidden) with optional `#L10` or
 * `#L10-L20`; `local:` is an absolute or `~/` path on the reader's computer: text only, never read,
 * resolved or checked against the disk here (POST /api/open-local may open it, Wave 16b). A Links section with any line that does not follow this
 * (or does not pass the link checks) is kept as written, as another section.
 *
 * An attachment line (Wave 16a) is a stored file (`attachment:` and its hash in the project's store, then its type, size,
 * who attached it and when) or a file on the reader's computer (`local:` and its path, then who and when; text only, as a
 * `local:` link). In the name, "\" and "]" are written "\\" and "\]". "by" may hold commas: the type and size are read from
 * the left and the time (ISO 8601, no space or comma) from the right. The server sets type, size, by and at
 * (modelEdits.ts `applyAttachmentChange`). At most 50 lines; as for Links, a section with any line that does not read back
 * exactly as written (or the same file twice) is kept as written, as another section.
 *
 * `impacts` is kept as written: items dp cannot read stay in the list, and a value that is no list at all is
 * `impactsRaw`, so neither makes the file unreadable (the rule `decision/impact-unknown` says so). An edit that
 * sets `impacts` checks only what it adds: an item that is already stored passes, also with a name that is gone.
 *
 * The front matter is the shared grammar of `frontMatter.ts`: `key: value` or `key: [a, b]` (block lists
 * `  - a` are read too), values in double quotes when they need them; `#` lines and blank lines are kept
 * as notes (`metaNotes`) and put back next to their key. Sections with other headings
 * and unknown keys are kept as written. A file that does not follow the format is reported and
 * never rewritten. Decisions are written only when they change, so a hand-formatted file keeps its
 * formatting until it is edited here.
 *
 * Decisions are part of the model: they are units (`modelUnits.ts`), so drafts, diffs, the three-way
 * merge and git versions include them (REC-04).
 */

import fs from "node:fs";
import path from "node:path";
import { atomicWrite, isHidden, isObj, joinLines, localPathProblem, type Obj } from "./util.js";
import { applyAttachmentChange, attachmentChange, attachmentEntry, ModelError, publicRef, refKey, slugify, type AttachOptions } from "./modelEdits.js";
import { cleanRel } from "./codeFiles.js";
import { joinFrontMatter, list, parseList, parseScalar, scalar, splitFrontMatter } from "./frontMatter.js";
import { isoDay } from "../shared/decisionAlerts.js";
import { impactHalves, impactItem, nameFinder, readImpact } from "../shared/characteristics.js";
import { safeLinkUrl } from "../shared/markdown.js";
import {
  ATTACHMENTS_PER_OBJECT,
  DECISION_KINDS,
  DECISION_LINK_KINDS,
  DECISION_STATUSES,
  type AttachmentRef,
  type Decision,
  type DecisionAlternative,
  type DecisionInput,
  type DecisionKind,
  type DecisionLink,
  type DecisionRenumber,
  type DecisionStatus,
  type DecisionSummary,
  type DecisionTrigger,
} from "../shared/types.js";

export const DECISIONS_DIR = "decisions";
export const DECISION_FILE_RE = /^(\d{4})-[a-z0-9-]*\.md$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Front matter keys in the order they are written, with the field each one fills. */
const META: [string, keyof Decision, "text" | "list"][] = [
  ["status", "status", "text"],
  ["kind", "kind", "text"],
  ["date", "date", "text"],
  ["proposed-by", "proposedBy", "text"],
  ["deciders", "deciders", "list"],
  ["affects", "affects", "list"],
  ["supersedes", "supersedes", "list"],
  ["superseded-by", "supersededBy", "list"],
  ["tags", "tags", "list"],
  ["assumptions", "assumptions", "list"],
  ["review-by", "reviewBy", "text"],
  ["decide-by", "decideBy", "text"],
  ["expires", "expires", "text"],
  ["applies-to", "appliesTo", "text"],
  // Last: an older dp writes a key it does not know after the ones it does, so it does not move this line.
  ["impacts", "impacts", "list"],
];
const META_KEYS = new Map(META.map(([k, f, t]) => [k, { field: f, type: t }]));

const SECTION = {
  context: "Context",
  decision: "Decision",
  alternatives: "Alternatives",
  consequences: "Consequences",
  compliance: "Compliance",
  links: "Links",
  attachments: "Attachments",
  triggers: "Revisit triggers",
} as const;
const WHY_NOT = "Why not now:";
const WOULD = "Would choose if:";
const ARROW = " (→ ";

export function blankDecision(id: string, file: string, title: string, kind: DecisionKind = "choice", date = isoDay()): Decision {
  return {
    id,
    file,
    title,
    status: "proposed",
    kind,
    date,
    deciders: [],
    affects: [],
    supersedes: [],
    supersededBy: [],
    tags: [],
    reviewBy: "",
    decideBy: "",
    expires: "",
    appliesTo: "",
    context: "",
    decision: "",
    alternatives: [],
    consequences: "",
    triggers: [],
    extra: [],
    extraMeta: [],
    links: [],
    compliance: "",
    assumptions: [],
    impacts: [],
    proposedBy: "",
    metaNotes: [],
  };
}

// ------------------------------------------------------------------ parse

/** Read one decision file. Never throws: a file that cannot be read comes back with `error` (and `raw`). */
export function parseDecision(file: string, text: string): Decision {
  const m = DECISION_FILE_RE.exec(file);
  const id = m?.[1] ?? file;
  try {
    if (!m) throw new Error("the file name must look like 0007-short-title.md");
    return parseStrict(id, file, text);
  } catch (e) {
    const d = blankDecision(id, file, file.replace(/\.md$/, ""));
    return { ...d, error: (e as Error).message, raw: text };
  }
}

function parseStrict(id: string, file: string, text: string): Decision {
  const fm = splitFrontMatter(text);
  const d = blankDecision(id, file, "", "choice", "");
  d.metaNotes = fm.notes;
  for (const [key, value] of fm.entries) {
    const known = META_KEYS.get(key);
    if (!known) {
      d.extraMeta.push([key, value]);
      continue;
    }
    if (key === "impacts") readImpacts(d, value);
    else if (known.type === "list") (d as unknown as Obj)[known.field] = value ? parseList(value) : [];
    else (d as unknown as Obj)[known.field] = value ? parseScalar(value) : "";
  }
  if (!(DECISION_STATUSES as readonly string[]).includes(d.status)) throw new Error(`"${d.status || "(none)"}" is not a status (${DECISION_STATUSES.join(", ")})`);
  if (!(DECISION_KINDS as readonly string[]).includes(d.kind)) throw new Error(`"${d.kind || "(none)"}" is not a kind (${DECISION_KINDS.join(", ")})`);

  // Body: "# Title", text before the first "##", then "##" sections.
  const body = fm.body.split("\n");
  const t = body.findIndex((l) => /^# /.test(l));
  if (t < 0) throw new Error('it has no "# Title" line');
  if (body.slice(0, t).some((l) => l.trim())) throw new Error('there is text between the front matter and the "# Title" line');
  d.title = (body[t] ?? "").slice(2).trim();
  const sections: { heading: string; lines: string[] }[] = [{ heading: "", lines: [] }];
  for (const l of body.slice(t + 1)) {
    if (/^## /.test(l)) sections.push({ heading: l.slice(3).trim(), lines: [] });
    else sections[sections.length - 1]!.lines.push(l);
  }
  const taken = new Set<string>();
  for (const s of sections) {
    const text = trimLines(s.lines);
    const h = s.heading.toLowerCase();
    const once = (k: string) => !taken.has(k) && (taken.add(k), true);
    if (!s.heading) {
      if (text) d.extra.push({ heading: "", body: text });
    } else if (h === "context" && once(h)) d.context = text;
    else if (h === "decision" && once(h)) d.decision = text;
    else if (h === "consequences" && once(h)) d.consequences = text;
    else if (h === "compliance" && once(h)) d.compliance = text;
    else if (h === "links" && !taken.has(h) && parseLinks(text)) {
      taken.add(h);
      d.links = parseLinks(text)!;
    } else if (h === "attachments" && !taken.has(h) && parseAttachments(text)) {
      taken.add(h);
      const files = parseAttachments(text)!;
      if (files.length) d.attachments = files;
    } else if (h === "alternatives" && !taken.has(h) && parseAlternatives(text)) {
      taken.add(h);
      d.alternatives = parseAlternatives(text)!;
    } else if (h === "revisit triggers" && !taken.has(h) && parseTriggers(text)) {
      taken.add(h);
      d.triggers = parseTriggers(text)!;
    } else d.extra.push({ heading: s.heading, body: text });
  }
  return d;
}

/** `impacts:` never makes a file unreadable: a value that is no list is kept as it is, in `impactsRaw`. */
function readImpacts(d: Decision, value: string): void {
  if (!value) return;
  try {
    d.impacts = parseList(value);
  } catch {
    d.impactsRaw = value;
  }
}

/** Lines joined, without blank lines at either end. */
function trimLines(lines: string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a]!.trim()) a++;
  while (b > a && !lines[b - 1]!.trim()) b--;
  return lines.slice(a, b).join("\n");
}

/** "### Name" blocks with "Why not now" / "Would choose if" bullets; null if the text has another shape. */
function parseAlternatives(text: string): DecisionAlternative[] | null {
  if (!text) return [];
  const lines = text.split("\n");
  if (!/^### /.test(lines[0] ?? "")) return null;
  const out: DecisionAlternative[] = [];
  let cur: DecisionAlternative | null = null;
  let mode: "notes" | "why" | "would" = "notes";
  let notes: string[] = [];
  const close = () => {
    if (cur) cur.notes = trimLines(notes);
  };
  for (const l of lines) {
    if (/^### /.test(l)) {
      close();
      cur = { name: l.slice(4).trim(), whyNot: "", wouldChooseIf: [], notes: "" };
      out.push(cur);
      notes = [];
      mode = "notes";
    } else if (l.startsWith(`- ${WHY_NOT}`)) {
      cur!.whyNot = l.slice(2 + WHY_NOT.length).trim();
      mode = "why";
    } else if (l.startsWith(`- ${WOULD}`)) {
      const rest = l.slice(2 + WOULD.length).trim();
      if (rest) cur!.wouldChooseIf.push(rest);
      mode = "would";
    } else if (mode === "would" && /^ {2}- /.test(l)) {
      cur!.wouldChooseIf.push(l.slice(4).trim());
    } else if (mode === "why" && /^ {2}\S/.test(l)) {
      cur!.whyNot += `\n${l.slice(2)}`;
    } else if (!l.trim() && mode !== "notes") {
      // a blank line between bullets
    } else {
      if (mode !== "notes") return null; // other text after the bullets: keep the section as written
      notes.push(l);
    }
  }
  close();
  return out;
}

const TRIGGER_RE = /^- \[([ xX])\] (.*)$/;

function parseTriggers(text: string): DecisionTrigger[] | null {
  if (!text) return [];
  const out: DecisionTrigger[] = [];
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    const m = TRIGGER_RE.exec(l);
    if (!m) return null;
    let t = m[2]!.trim();
    let alternative = "";
    const a = t.lastIndexOf(ARROW);
    if (a >= 0 && t.endsWith(")")) {
      alternative = t.slice(a + ARROW.length, -1).trim();
      t = t.slice(0, a).trim();
    }
    out.push({ text: t, met: m[1] !== " ", alternative });
  }
  return out;
}

// ------------------------------------------------------------------ links

const NOTE_SEP = " — ";
const MAX_LINKS = 50;
const MAX_LINK_TITLE = 200;
const MAX_LINK_NOTE = 500;
const MAX_TARGET = 2000;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const CODE_LINES_RE = /^(.*?)(?:#L([1-9]\d*)(?:-L([1-9]\d*))?)?$/;
const LINK_LINE_RE = /^- \[([^\]\n]*)\]\((.*)$/;

/** A link's target as written in the file: the URL, `code:path#L10-L20` or `local:path`. */
function linkHref(l: DecisionLink): string {
  if (l.kind === "web") return l.target;
  if (l.kind === "local") return `local:${l.target}`;
  const lines = l.lines ? (l.lines.from === l.lines.to ? `#L${l.lines.from}` : `#L${l.lines.from}-L${l.lines.to}`) : "";
  return `code:${l.target}${lines}`;
}

const linkLine = (l: DecisionLink): string => `- [${l.title}](${linkHref(l)})${l.note ? `${NOTE_SEP}${l.note}` : ""}`;

/** Why a link cannot be kept, or null. Text checks only: no path is ever read, resolved or looked up. */
export function linkProblem(l: DecisionLink): string | null {
  if (!l.title || l.title.length > MAX_LINK_TITLE) return `A link's title must be 1 to ${MAX_LINK_TITLE} characters.`;
  if (/[\]\n\r]/.test(l.title) || CONTROL_RE.test(l.title) || l.title !== l.title.trim()) return `The link title "${l.title}" cannot hold "]", a line break or control characters.`;
  if (l.note.length > MAX_LINK_NOTE) return `The note on the link "${l.title}" is longer than ${MAX_LINK_NOTE} characters.`;
  if (CONTROL_RE.test(l.note) || l.note !== l.note.trim()) return `The note on the link "${l.title}" cannot hold a line break or control characters.`;
  const t = l.target;
  if (!t) return `The link "${l.title}" has no target.`;
  // The target ends at the first ")" followed by the end of the line or " — ".
  if (t.includes(`)${NOTE_SEP}`)) return `The target of the link "${l.title}" cannot contain ")${NOTE_SEP}".`;
  if (l.kind === "web") {
    if (l.lines) return `The link "${l.title}" is a web page: it has no lines.`;
    if (t.length > MAX_TARGET || safeLinkUrl(t) === null) return `The link "${l.title}" must be an http or https address with no spaces.`;
    return null;
  }
  if (l.kind === "code") {
    if (t.length > MAX_TARGET || CONTROL_RE.test(t)) return `The file path of the link "${l.title}" is too long or holds control characters.`;
    if (cleanRel(t) !== t || t.startsWith("~")) return `The link "${l.title}" must name a file inside the code folder, as a plain relative path (no "..", no leading "/").`;
    if (isHidden(t)) return `The link "${l.title}" names a hidden file or folder (a name starting with a dot), which cannot be linked.`;
    if (/#L\d/.test(t)) return `The file path of the link "${l.title}" cannot contain "#L".`;
    if (l.lines) {
      const { from, to } = l.lines;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return `The lines of the link "${l.title}" must be whole numbers from 1, the first not after the last.`;
    }
    return null;
  }
  if (l.kind === "local") {
    if (l.lines) return `The link "${l.title}" is a file on your computer: it has no lines.`;
    return localPathProblem(t, `the link "${l.title}"`); // the rule a local attachment follows too
  }
  return `A link's kind must be one of: ${DECISION_LINK_KINDS.join(", ")}.`;
}

/** One `- [title](target) — note` line, or null. */
function parseLinkLine(line: string): DecisionLink | null {
  const m = LINK_LINE_RE.exec(line);
  if (!m) return null;
  const title = m[1]!;
  const rest = m[2]!;
  // The target ends at the first ")" that ends the line or is followed by " — ".
  let close = -1;
  for (let i = rest.indexOf(")"); i >= 0; i = rest.indexOf(")", i + 1)) {
    if (i === rest.length - 1 || rest.startsWith(NOTE_SEP, i + 1)) {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  const href = rest.slice(0, close);
  const note = close === rest.length - 1 ? "" : rest.slice(close + 1 + NOTE_SEP.length);
  let link: DecisionLink;
  if (href.startsWith("code:")) {
    const cm = CODE_LINES_RE.exec(href.slice(5))!;
    link = { title, kind: "code", target: cm[1]!, note };
    if (cm[2]) link.lines = { from: Number(cm[2]), to: Number(cm[3] ?? cm[2]) };
  } else if (href.startsWith("local:")) link = { title, kind: "local", target: href.slice(6), note };
  else if (/^https?:\/\//i.test(href)) link = { title, kind: "web", target: href, note };
  else return null;
  // Only a link that is written back exactly as read, and passes the checks, is read as a link.
  if (linkProblem(link) !== null || linkLine(link) !== line) return null;
  return link;
}

/** The lines of a Links section; null if any line is not a link (the section is then kept as written). */
function parseLinks(text: string): DecisionLink[] | null {
  if (!text) return [];
  const out: DecisionLink[] = [];
  for (const l of text.split("\n")) {
    const link = parseLinkLine(l);
    if (!link) return null;
    out.push(link);
  }
  return out.length > MAX_LINKS ? null : out;
}

// ------------------------------------------------------------------ attachments (Wave 16a)

/** The most lines an Attachments section is read with (as many as a decision may hold). */
const MAX_ATTACHMENTS = ATTACHMENTS_PER_OBJECT;
/** The rest of a stored file's line after its name: the hash, then type, size, by and at (at: no space, no comma). */
const STORED_REST_RE = /^attachment:([0-9a-f]{64})\) — ([a-z]+), (\d+) bytes, (.+), ([^ ,]+)$/;
/** The end of a local path in its line: the first ") — ". A local path holding it is refused (`applyAttachmentChange`). */
const LOCAL_END = `)${NOTE_SEP}`;

const escapeName = (name: string): string => name.replace(/[\\\]]/g, (ch) => `\\${ch}`);

/** One attachment's line in a decision file. */
export function attachmentLine(a: AttachmentRef): string {
  const head = `- [${escapeName(a.name)}](`;
  return "hash" in a ? `${head}attachment:${a.hash})${NOTE_SEP}${a.type}, ${a.size} bytes, ${a.by}, ${a.at}` : `${head}local:${a.local}${LOCAL_END}${a.by}, ${a.at}`;
}

/** One attachment line, or null when it is not one (or does not read back exactly as written, or is not a usable entry). */
function parseAttachmentLine(line: string): AttachmentRef | null {
  if (!line.startsWith("- [")) return null;
  let name = "";
  let i = 3;
  for (; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "]") break;
    if (ch === "\\") {
      const next = line[i + 1];
      if (next !== "\\" && next !== "]") return null;
      name += next;
      i++;
    } else name += ch;
  }
  if (line[i] !== "]" || line[i + 1] !== "(") return null;
  const rest = line.slice(i + 2);
  let v: unknown;
  const m = STORED_REST_RE.exec(rest);
  if (m) v = { hash: m[1], name, type: m[2], size: Number(m[3]), by: m[4], at: m[5] };
  else if (rest.startsWith("local:")) {
    const end = rest.indexOf(LOCAL_END);
    if (end < 0) return null;
    const tail = rest.slice(end + LOCAL_END.length);
    const comma = tail.lastIndexOf(", ");
    if (comma < 0) return null;
    v = { local: rest.slice("local:".length, end), name, by: tail.slice(0, comma), at: tail.slice(comma + 2) };
  } else return null;
  const e = attachmentEntry(v);
  if (!e) return null;
  const a = publicRef(e);
  return attachmentLine(a) === line ? a : null;
}

/** The lines of an Attachments section; null if any line is not an attachment, a file is there twice or there are more
 *  than MAX_ATTACHMENTS (the section is then kept as written). */
function parseAttachments(text: string): AttachmentRef[] | null {
  if (!text) return [];
  const out: AttachmentRef[] = [];
  const seen = new Set<string>();
  for (const l of text.split("\n")) {
    const a = parseAttachmentLine(l);
    if (!a || seen.has(refKey(a))) return null;
    seen.add(refKey(a));
    out.push(a);
  }
  return out.length > MAX_ATTACHMENTS ? null : out;
}

// ------------------------------------------------------------------ write

/** The file text of a decision (the file as it was, for one that cannot be read). */
export function serializeDecision(d: Decision): string {
  if (d.error !== undefined) return d.raw ?? "";
  const entries: [string, string][] = [];
  for (const [key, field, type] of META) {
    if (key === "impacts" && d.impactsRaw !== undefined) {
      entries.push([key, d.impactsRaw]);
      continue;
    }
    const v = d[field] ?? (type === "list" ? [] : "");
    if (type === "list") {
      if ((v as string[]).length) entries.push([key, list(v as string[])]);
    } else if (v || key === "status" || key === "kind" || key === "date") entries.push([key, scalar(v as string)]);
  }
  for (const [k, v] of d.extraMeta) entries.push([k, v]);

  const blocks: string[] = [`# ${d.title}`];
  const pre = d.extra.find((s) => s.heading === "");
  if (pre) blocks.push(pre.body);
  const section = (heading: string, body: string) => blocks.push(body ? `## ${heading}\n\n${body}` : `## ${heading}`);
  section(SECTION.context, d.context);
  section(SECTION.decision, d.decision);
  if (d.alternatives.length) {
    const alts = d.alternatives.map((a) => {
      const parts = [`### ${a.name}`];
      if (a.notes) parts.push(a.notes);
      const bullets: string[] = [];
      if (a.whyNot) bullets.push(`- ${WHY_NOT} ${a.whyNot.split("\n").join("\n  ")}`);
      if (a.wouldChooseIf.length) bullets.push(`- ${WOULD}`, ...a.wouldChooseIf.map((c) => `  - ${c}`));
      if (bullets.length) parts.push(bullets.join("\n"));
      return parts.join("\n\n");
    });
    section(SECTION.alternatives, alts.join("\n\n"));
  }
  if (d.consequences) section(SECTION.consequences, d.consequences);
  if (d.compliance) section(SECTION.compliance, d.compliance);
  if (d.links?.length) section(SECTION.links, d.links.map(linkLine).join("\n"));
  if (d.attachments?.length) section(SECTION.attachments, d.attachments.map(attachmentLine).join("\n"));
  if (d.triggers.length) {
    section(SECTION.triggers, d.triggers.map((t) => `- [${t.met ? "x" : " "}] ${t.text}${t.alternative ? `${ARROW}${t.alternative})` : ""}`).join("\n"));
  }
  for (const s of d.extra) if (s.heading) section(s.heading, s.body);
  return joinFrontMatter(entries, d.metaNotes ?? [], `\n${blocks.join("\n\n")}\n`);
}

// ------------------------------------------------------------------ files

export const decisionsDir = (modelDir: string): string => path.join(modelDir, DECISIONS_DIR);

/** The numbers of the decision files in `<modelDir>/decisions/`, from the file names only (no file is read). */
export function decisionNumbersIn(modelDir: string): string[] {
  try {
    return fs
      .readdirSync(decisionsDir(modelDir))
      .map((f) => DECISION_FILE_RE.exec(f)?.[1])
      .filter((x): x is string => x !== undefined);
  } catch {
    return [];
  }
}

/** Decision file names in a folder, sorted. */
function decisionFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".md") && /^\d{4}-/.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Whether `dir`, a folder of decisions, is there and dp cannot list it: it looks empty then, and is not known to be. */
export function decisionsUnlisted(dir: string): boolean {
  try {
    fs.readdirSync(dir);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/** The decisions in `<modelDir>/decisions/`, by file name. */
export function readDecisions(modelDir: string): Decision[] {
  const dir = decisionsDir(modelDir);
  return decisionFiles(dir).map((f) => parseDecision(f, fs.readFileSync(path.join(dir, f), "utf-8")));
}

/** A cheap fingerprint of the decision files (names, sizes, times and which file it is, as in project.ts), to notice changes on disk. */
export function decisionsStamp(modelDir: string): string {
  const dir = decisionsDir(modelDir);
  return decisionFiles(dir)
    .map((f) => {
      try {
        const s = fs.statSync(path.join(dir, f), { bigint: true });
        return `${f}:${s.mtimeNs}:${s.size}:${s.ino}`;
      } catch {
        return `${f}:-`;
      }
    })
    .join(",");
}

const same = (a: Decision, b: Decision) => JSON.stringify(a) === JSON.stringify(b);

/** Write the decisions that differ from `before`, delete files no longer listed. A file that cannot be read is written only as
 *  the text it is: when it is new (carried in by a draft), or when the other version of it says something else (a repair, or the
 *  undo of one). `touch` is told of each file before it is written or deleted. */
export function writeDecisions(modelDir: string, before: Decision[], after: Decision[], touch?: (file: string) => void): void {
  const dir = decisionsDir(modelDir);
  const old = new Map(before.map((d) => [d.file, d]));
  const keep = new Set(after.map((d) => d.file));
  for (const d of after) {
    const o = old.get(d.file);
    const unread = o?.error !== undefined && d.error !== undefined && serializeDecision(o) === serializeDecision(d);
    if (o && (unread || same(o, d)) && fs.existsSync(path.join(dir, d.file))) continue;
    if (!DECISION_FILE_RE.test(d.file)) throw new ModelError(`"${d.file}" is not a valid decision file name.`);
    touch?.(path.join(dir, d.file));
    atomicWrite(path.join(dir, d.file), serializeDecision(d));
  }
  for (const f of old.keys()) {
    if (keep.has(f) || !DECISION_FILE_RE.test(f)) continue;
    touch?.(path.join(dir, f));
    fs.rmSync(path.join(dir, f), { force: true });
  }
}

// ------------------------------------------------------------------ summaries and checks

/** The assumptions `d` cites that are in `wrong` (the IDs of the checklist's assumptions marked wrong), in the order cited. */
export const assumptionsWrongOf = (d: Pick<Decision, "assumptions">, wrong: ReadonlySet<string>): string[] => (d.assumptions ?? []).filter((id) => wrong.has(id));

/** `wrong`: the IDs of the checklist's assumptions marked wrong (`wrongAssumptionIds` in checklist.ts); none when left out. */
export function decisionSummary(d: Decision, wrong: ReadonlySet<string> = new Set()): DecisionSummary {
  return {
    id: d.id,
    file: d.file,
    title: d.title,
    status: d.status,
    kind: d.kind,
    date: d.date,
    affects: d.affects,
    tags: d.tags,
    supersedes: d.supersedes,
    supersededBy: d.supersededBy,
    reviewBy: d.reviewBy,
    decideBy: d.decideBy,
    expires: d.expires,
    triggers: { open: d.triggers.filter((t) => !t.met).length, met: d.triggers.filter((t) => t.met).length },
    assumptionsWrong: assumptionsWrongOf(d, wrong),
    ...(d.error !== undefined ? { error: d.error } : {}),
  };
}

/** Problems that block saving: unreadable files, two files with one number, broken links, bad dates. */
export function decisionErrors(decs: Decision[]): string[] {
  const out: string[] = [];
  const ids = new Map<string, number>();
  for (const d of decs) ids.set(d.id, (ids.get(d.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) out.push(`${n} decision files have the number ${id}.`);
  for (const d of decs) {
    if (d.error !== undefined) {
      out.push(`Decision file "${d.file}" cannot be read: ${d.error}.`);
      continue;
    }
    for (const s of d.supersedes) if (!ids.has(s)) out.push(`Decision ${d.id} replaces decision ${s}, which does not exist.`);
    for (const [label, v] of [
      ["date", d.date],
      ["review-by", d.reviewBy],
      ["decide-by", d.decideBy],
      ["expires", d.expires],
    ] as const) {
      if (v && !DATE_RE.test(v)) out.push(`Decision ${d.id}: ${label} "${v}" is not a date like 2026-11-15.`);
    }
  }
  return out;
}

/** What decisions are about that is no longer in the model, one entry per decision and ID, with the line `dp check` prints. */
export function goneSubjects(decs: readonly Decision[], exists: (id: string) => boolean): { decision: Decision; id: string; line: string }[] {
  return decs.flatMap((d) => d.affects.filter((a) => !exists(a)).map((id) => ({ decision: d, id, line: `Decision ${d.id} "${d.title}" is about "${id}", which is no longer in the model.` })));
}

/** Problems worth a look that do not block saving: decisions about objects no longer in the model. */
export const decisionWarnings = (decs: Decision[], exists: (id: string) => boolean): string[] => goneSubjects(decs, exists).map((g) => g.line);

// ------------------------------------------------------------------ edits

const MAX_TEXT = 100_000;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function text(v: unknown, what: string, oneLine = false): string {
  if (typeof v !== "string") throw new ModelError(`${what} must be text.`);
  if (v.length > MAX_TEXT) throw new ModelError(`${what} is too long.`);
  const s = oneLine ? joinLines(v).trim() : v.replace(/\r\n?/g, "\n").trim();
  // A "## " line inside a section would start a new section when the file is read back.
  return oneLine ? s : s.replace(/^(#{1,2}) /gm, "### ");
}

function texts(v: unknown, what: string): string[] {
  if (!Array.isArray(v)) throw new ModelError(`${what} must be a list.`);
  return v.map((x, i) => text(x, `${what} item ${i + 1}`, true)).filter(Boolean);
}

function date(v: unknown, what: string): string {
  const s = text(v, what, true);
  if (s && !DATE_RE.test(s)) throw new ModelError(`${what} must be a date like 2026-11-15.`);
  return s;
}

export const MAX_IMPACTS = 40;
const MAX_IMPACT_LENGTH = 200;

/**
 * A client's expected impacts. An item that is `stored` passes as it is, so a decision that names a characteristic which is gone
 * can still be saved. A new one must be readable and name a characteristic of `names`, and is stored as the list spells it.
 */
function impactsInput(stored: readonly string[], v: unknown, names: readonly string[]): string[] {
  if (!Array.isArray(v)) throw new ModelError("Expected impacts must be a list.");
  if (v.length > Math.max(MAX_IMPACTS, stored.length)) throw new ModelError(`A decision can name at most ${MAX_IMPACTS} expected impacts.`);
  const items = v.map((x, i) => {
    if (typeof x !== "string") throw new ModelError(`Expected impact ${i + 1} must be text.`);
    return x;
  });
  // Each stored item passes as often as it is stored: a file written by hand can hold one twice, and its sum stays.
  const left = new Map<string, number>();
  for (const x of stored) left.set(x, (left.get(x) ?? 0) + 1);
  const kept = items.map((x) => {
    const n = left.get(x) ?? 0;
    if (n) left.set(x, n - 1);
    return n > 0;
  });
  const listed = nameFinder(names);
  /** The characteristic an item is about, as far as it can be told. */
  const about = (item: string): string | null => {
    const name = impactHalves(item)?.name;
    return name === undefined ? null : (listed(name) ?? name);
  };
  const taken = new Set(items.filter((_x, i) => kept[i]).map(about));
  const out = items.map((item, i) => {
    if (kept[i] || !item.trim()) return item;
    if (item.length > MAX_IMPACT_LENGTH) throw new ModelError(`Expected impact ${i + 1} is longer than ${MAX_IMPACT_LENGTH} characters.`);
    if (/[\r\n\u2028\u2029]/.test(item)) throw new ModelError(`Expected impact ${i + 1} must be one line.`);
    const h = impactHalves(item);
    if (!h) throw new ModelError(`"${item}" is not an expected impact: write the characteristic, a colon and the stars, like Scalability:+1.`);
    const name = listed(h.name);
    const read = readImpact(item);
    if (!read) throw new ModelError(`The expected impact on ${name ?? h.name} must be from -4 to +4 in steps of 0.25, and not 0.`);
    if (name === null) throw new ModelError(`"${h.name}" is not in the list of characteristics.`);
    if (taken.has(name)) throw new ModelError(`Two expected impacts are on ${name}.`);
    taken.add(name);
    return impactItem(name, read.change);
  });
  return out.filter((x) => x.trim());
}

/** Checklist item IDs (`checklist.ts`, prefix "k"). */
const CHECKLIST_ID_RE = /^k-[0-9a-f]{10}$/;

/** A client's links, checked as text only (`linkProblem`): nothing here reads, stats or resolves a path. */
function linksInput(v: unknown): DecisionLink[] {
  if (!Array.isArray(v)) throw new ModelError("Links must be a list.");
  if (v.length > MAX_LINKS) throw new ModelError(`A decision can have at most ${MAX_LINKS} links.`);
  return v.map((x, n) => {
    if (!isObj(x)) throw new ModelError(`Link ${n + 1} must be an object.`);
    const str = (f: unknown, what: string) => {
      if (f === undefined || f === null) return "";
      if (typeof f !== "string") throw new ModelError(`Link ${n + 1}'s ${what} must be text.`);
      return f.trim();
    };
    const kind = x.kind;
    if (!(DECISION_LINK_KINDS as readonly unknown[]).includes(kind)) throw new ModelError(`Link ${n + 1}'s kind must be one of: ${DECISION_LINK_KINDS.join(", ")}.`);
    let target = str(x.target, "target");
    if (kind !== "web" && target.startsWith(`${String(kind)}:`)) target = target.slice(String(kind).length + 1);
    const link: DecisionLink = { title: str(x.title, "title"), kind: kind as DecisionLink["kind"], target, note: str(x.note, "note") };
    if (x.lines !== undefined && x.lines !== null) {
      if (!isObj(x.lines)) throw new ModelError(`Link ${n + 1}'s lines must be an object like {"from": 10, "to": 20}.`);
      const from = x.lines.from;
      const to = x.lines.to ?? from;
      if (typeof from !== "number" || typeof to !== "number") throw new ModelError(`Link ${n + 1}'s lines must be numbers.`);
      link.lines = { from, to };
    }
    const why = linkProblem(link);
    if (why) throw new ModelError(why);
    return link;
  });
}

/** Check a client's fields and copy them onto `d`. `attachments` (an AttachmentChange) needs `attach`: who attaches, when,
 *  and the store's files (set by the server, never by the client). `characteristics`: the names in the list of the version that is
 *  edited, which a new item of `impacts` must be one of. */
export function applyInput(d: Decision, input: unknown, attach?: AttachOptions, characteristics: readonly string[] = []): void {
  if (!isObj(input)) throw new ModelError("A decision must be a JSON object.");
  const i = input as Obj;
  if (i.title !== undefined) {
    const t = text(i.title, "The title", true);
    if (!t) throw new ModelError("A decision needs a title.");
    d.title = t;
  }
  if (i.status !== undefined) {
    if (!(DECISION_STATUSES as readonly unknown[]).includes(i.status)) throw new ModelError(`Status must be one of: ${DECISION_STATUSES.join(", ")}.`);
    d.status = i.status as DecisionStatus;
  }
  if (i.kind !== undefined) {
    if (!(DECISION_KINDS as readonly unknown[]).includes(i.kind)) throw new ModelError(`Kind must be one of: ${DECISION_KINDS.join(", ")}.`);
    d.kind = i.kind as DecisionKind;
  }
  if (i.date !== undefined) d.date = date(i.date, "The date") || d.date;
  for (const k of ["deciders", "affects", "supersedes", "tags"] as const) {
    if (i[k] !== undefined) d[k] = [...new Set(texts(i[k], cap(k)))];
  }
  if (i.reviewBy !== undefined) d.reviewBy = date(i.reviewBy, "Review by");
  if (i.decideBy !== undefined) d.decideBy = date(i.decideBy, "Decide by");
  if (i.expires !== undefined) d.expires = date(i.expires, "Expires");
  if (i.appliesTo !== undefined) d.appliesTo = text(i.appliesTo, "Applies to", true);
  for (const k of ["context", "decision", "consequences", "compliance"] as const) if (i[k] !== undefined) d[k] = text(i[k], cap(k));
  if (i.links !== undefined) d.links = linksInput(i.links);
  if (i.impacts !== undefined) {
    d.impacts = impactsInput(d.impacts, i.impacts, characteristics);
    delete d.impactsRaw;
  }
  if (i.attachments !== undefined) {
    if (!attach) throw new ModelError('Files are attached to a decision only through its attachments (POST or PUT /api/decisions with "attachments").');
    // A section dp could not read is kept as written: a second, written beside it, would leave two.
    if (d.extra.some((s) => s.heading.trim().toLowerCase() === "attachments")) {
      throw new ModelError(`The Attachments section of decision ${d.id} has a line dp cannot read, so dp will not change it. Fix it in a text editor first.`);
    }
    const next = applyAttachmentChange(d.attachments ?? [], attachmentChange(i.attachments), attach, { max: MAX_ATTACHMENTS, what: "A decision", decision: true }).map(publicRef);
    if (next.length) d.attachments = next;
    else delete d.attachments;
  }
  if (i.assumptions !== undefined) {
    const ids = [...new Set(texts(i.assumptions, "Assumptions"))];
    const bad = ids.find((x) => !CHECKLIST_ID_RE.test(x));
    if (bad !== undefined) throw new ModelError(`"${bad}" is not a checklist item ID (like k-0123456789).`);
    d.assumptions = ids;
  }
  if (i.alternatives !== undefined) {
    if (!Array.isArray(i.alternatives)) throw new ModelError("Alternatives must be a list.");
    d.alternatives = i.alternatives.map((a, n) => {
      if (!isObj(a)) throw new ModelError(`Alternative ${n + 1} must be an object.`);
      const name = text(a.name ?? "", `Alternative ${n + 1}'s name`, true);
      if (!name) throw new ModelError(`Alternative ${n + 1} needs a name.`);
      const whyNot = text(a.whyNot ?? "", `Why not "${name}"`).replace(/\n{2,}/g, "\n");
      return { name, whyNot, wouldChooseIf: texts(a.wouldChooseIf ?? [], `Conditions for "${name}"`), notes: text(a.notes ?? "", `Notes on "${name}"`) };
    });
    const names = d.alternatives.map((a) => a.name);
    const dup = names.find((n, k) => names.indexOf(n) !== k);
    if (dup) throw new ModelError(`Two alternatives are named "${dup}".`);
  }
  if (i.triggers !== undefined) {
    if (!Array.isArray(i.triggers)) throw new ModelError("Revisit triggers must be a list.");
    d.triggers = i.triggers
      .map((t, n) => {
        if (!isObj(t)) throw new ModelError(`Trigger ${n + 1} must be an object.`);
        return { text: text(t.text ?? "", `Trigger ${n + 1}`, true), met: t.met === true, alternative: text(t.alternative ?? "", `Trigger ${n + 1}'s alternative`, true) };
      })
      .filter((t) => t.text);
  }
}

/** Keep `supersededBy` and the "superseded" status in step with the accepted decisions' `supersedes`. */
export function syncSupersedes(decs: Decision[]): void {
  const by = new Map<string, string[]>();
  for (const d of decs) {
    if (d.error !== undefined || d.status !== "accepted") continue;
    for (const s of d.supersedes) by.set(s, [...(by.get(s) ?? []), d.id]);
  }
  for (const d of decs) {
    if (d.error !== undefined) continue;
    const next = (by.get(d.id) ?? []).sort();
    if (next.length && d.status !== "superseded") d.status = "superseded";
    if (JSON.stringify(next) !== JSON.stringify(d.supersededBy)) d.supersededBy = next;
  }
}

function find(decs: Decision[], id: string): Decision {
  const d = decs.find((x) => x.id === id);
  if (!d) throw new ModelError(`No decision ${id}.`);
  if (d.error !== undefined) throw new ModelError(`Decision file "${d.file}" cannot be read (${d.error}). Fix it in a text editor first.`);
  return d;
}

/** The number after the highest of `decs` and `taken` (numbers used elsewhere: main and the open drafts). */
export const nextId = (decs: Decision[], taken: Iterable<string> = []): string =>
  String(Math.max(0, ...decs.map((d) => Number(d.id) || 0), ...[...taken].map((x) => Number(x) || 0)) + 1).padStart(4, "0");
/** `0007-short-title.md`: the title's slug, cut at a word boundary to at most 50 characters. */
function fileFor(id: string, title: string): string {
  let slug = slugify(title);
  if (slug.length > 50) slug = slug.slice(0, 51).replace(/-[^-]*$/, "") || slug.slice(0, 50);
  return `${id}-${slug}.md`;
}

export interface CreateDecisionOptions {
  /** Numbers already used elsewhere (main and every open draft, `Drafts.decisionNumbers`): the new one goes above them all. */
  taken?: Iterable<string>;
  /** Who files it (`proposed-by`). Set by the server from the signed-in person, never from the client's input. */
  proposedBy?: string;
  /** Who attaches files and when (`attachments` in the input; set by the server). */
  attach?: AttachOptions;
  /** The names in the list of characteristics, for `impacts` in the input; left out: a new expected impact is refused. */
  characteristics?: readonly string[];
}

/** Add a decision; returns its ID. */
export function createDecision(decs: Decision[], input: unknown, opts: CreateDecisionOptions = {}): string {
  const title = isObj(input) && typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new ModelError("A decision needs a title.");
  const id = nextId(decs, opts.taken);
  if (Number(id) > 9999) throw new ModelError("There are no decision numbers left.");
  const d = blankDecision(id, fileFor(id, title), title);
  applyInput(d, input, opts.attach, opts.characteristics);
  if (opts.proposedBy) d.proposedBy = text(opts.proposedBy, "Proposed by", true);
  checkLinks(decs, d);
  decs.push(d);
  syncSupersedes(decs);
  return id;
}

/** Change a decision. `attach`: who attaches files and when, needed when the input has `attachments` (set by the server).
 *  `characteristics`: as in `CreateDecisionOptions`. */
export function updateDecision(decs: Decision[], id: string, input: DecisionInput | unknown, attach?: AttachOptions, characteristics?: readonly string[]): void {
  const d = find(decs, id);
  applyInput(d, input, attach, characteristics);
  checkLinks(decs, d);
  syncSupersedes(decs);
}

export function setDecisionStatus(decs: Decision[], id: string, status: unknown): void {
  updateDecision(decs, id, { status });
}

/** Remove a decision and the links to it from the others. */
export function deleteDecision(decs: Decision[], id: string): void {
  const i = decs.findIndex((x) => x.id === id);
  if (i < 0) throw new ModelError(`No decision ${id}.`);
  decs.splice(i, 1);
  for (const d of decs) {
    if (d.error !== undefined) continue;
    d.supersedes = d.supersedes.filter((s) => s !== id);
  }
  syncSupersedes(decs);
}

function checkLinks(decs: Decision[], d: Decision): void {
  for (const s of d.supersedes) {
    if (s === d.id) throw new ModelError("A decision cannot replace itself.");
    if (!decs.some((x) => x.id === s)) throw new ModelError(`There is no decision ${s} to replace.`);
  }
}

/** The decisions about an element or relationship. (Deleting the object leaves them as they are:
 *  they stay readable, and `dp check` warns.) */
export function decisionsAbout(decs: Decision[], id: string): Decision[] {
  return decs.filter((d) => d.affects.includes(id));
}

// ------------------------------------------------------------------ merge support

/**
 * Before a three-way merge (applying a draft): decisions the draft added whose number main has
 * also used since (for a different file) get the next free numbers, and the draft's links to them
 * follow. Without this, two people writing decisions in parallel would always conflict.
 * `taken`: numbers used elsewhere (the other open drafts), which the new numbers also avoid.
 * `given`: the number that a decision of the draft gets, by its file, although main has the same file: both are kept (rebase.ts).
 * Returns the draft's decisions, renumbered (the input is not changed), and the renames.
 */
export function planRenumbering(
  base: Decision[],
  ours: Decision[],
  theirs: Decision[],
  taken: Iterable<string> = [],
  given: ReadonlyMap<string, string> = new Map(),
): { decisions: Decision[]; renumbered: DecisionRenumber[] } {
  const baseFiles = new Set(base.map((d) => d.file));
  const ourIds = new Map(ours.map((d) => [d.id, d.file]));
  const out = structuredClone(theirs);
  const used = new Set([...ours, ...theirs].map((d) => d.id));
  let n = Math.max(0, ...[...used, ...taken].map((x) => Number(x) || 0));
  const renamed = new Map<string, string>();
  const renumbered: DecisionRenumber[] = [];
  for (const d of out) {
    if (baseFiles.has(d.file)) continue;
    const ourFile = ourIds.get(d.id);
    const own = given.get(d.file);
    if (own === undefined && (ourFile === undefined || ourFile === d.file)) continue;
    const id = own ?? String(++n).padStart(4, "0");
    renamed.set(d.id, id);
    renumbered.push({ from: d.id, to: id, title: d.title });
    d.file = `${id}${d.file.slice(d.id.length)}`;
    d.id = id; // an unreadable file keeps its text; only its name changes
  }
  if (renamed.size) {
    for (const d of out) {
      d.supersedes = d.supersedes.map((s) => renamed.get(s) ?? s);
      d.supersededBy = d.supersededBy.map((s) => renamed.get(s) ?? s);
    }
  }
  return { decisions: out, renumbered };
}

/** `planRenumbering`'s decisions only. */
export function renumberAdded(base: Decision[], ours: Decision[], theirs: Decision[], taken: Iterable<string> = []): Decision[] {
  return planRenumbering(base, ours, theirs, taken).decisions;
}
