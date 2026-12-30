/**
 * What the search (Ctrl/Cmd+K, CAN-14) shows, as rows in groups: what each row says, where it leads, and in which order. Pure: no React, no DOM.
 *
 * What a part of a word finds comes from the state of the page, at once (`instantGroups`): pages, elements, lines, diagrams and flows.
 * The server's answers come later (`laterGroups`) and add groups below those. What is called exactly what was typed goes above all of them
 * (`exactFirst`), also when it comes later: that is the one thing that moves the rows on screen, and the page keeps them in place for a
 * person who went to one of them.
 *
 * A group shows its first few rows, and `showAll` is what its button says when there are more. `oneKind` is the list behind that button:
 * everything of that kind, with a heading that says how many, and that says so when even this is not all.
 */

import { inlineMarkdown, inlineText } from "../../../src/shared/markdown.js";
import { withoutLineBreaks } from "../../../src/shared/text.js";
import { foldAccents, tokenize } from "../../../src/shared/words.js";
import {
  DECISION_STATUS_LABEL,
  FIND_FILES_MAX,
  FIND_KIND_MAX,
  FIND_KINDS,
  type AppState,
  type BmoFindHit,
  type FindCounts,
  type FindFile,
  type FindKind,
  type Relationship,
} from "../../../src/shared/types.js";
import { KIND_LABEL, LEVEL_LABEL } from "../types.js";
import { diagramNames, pathNames, type NamedDiagram } from "./diagramNames.js";
import { plural } from "./plural.js";

/** Pages of the app that a search finds by name or keyword (picking one opens it). */
export const SEARCH_PAGES: { page: string; label: string; sub: string; keywords: string[] }[] = [
  { page: "decisions", label: "Decisions", sub: "Architecture decision records (ADRs)", keywords: ["decisions", "decision", "adr", "adrs", "architecture decision record", "records"] },
  { page: "reference", label: "Reference notes", sub: "Patterns and anti-patterns", keywords: ["reference", "notes", "patterns", "anti-patterns", "library"] },
  {
    page: "model",
    label: "Model",
    sub: "Elements, lines, technologies and flows as tables",
    keywords: ["model", "table", "tables", "list", "elements", "lines", "technologies", "flows", "no description", "no technology"],
  },
  { page: "dependencies", label: "Dependencies", sub: "What uses an element, and what it uses", keywords: ["dependencies", "dependency", "depends on", "used by", "impact"] },
  { page: "notes", label: "Notes", sub: "Every note and sticky note", keywords: ["notes", "stickies", "sticky"] },
  {
    page: "access",
    label: "Data access",
    sub: "Who creates, reads, updates and deletes which data",
    keywords: ["data access", "access", "crud", "create read update delete", "sensitive", "who can"],
  },
  {
    page: "findings",
    label: "Findings",
    sub: "What dp found that needs a look",
    keywords: ["findings", "finding", "warnings", "problems", "check", "acknowledge", "bottleneck"],
  },
  {
    page: "rules",
    label: "Rules",
    sub: "Which checks run, how serious each is, and its limits",
    keywords: ["rules", "rule", "presets", "c4 basics", "microservices", "event-driven", "security basics", "layers", "checks", "severity", "limits", "switch off"],
  },
  {
    page: "metrics",
    label: "Metrics",
    sub: "Coupling, instability and cycles",
    keywords: ["metrics", "metric", "coupling", "instability", "cycle", "cycles", "afferent", "efferent", "depends"],
  },
  {
    page: "characteristics",
    label: "Characteristics",
    sub: "Needed and current stars of each part",
    keywords: ["characteristics", "characteristic", "stars", "rating", "ratings", "needed", "gap", "qualities", "quality", "ilities"],
  },
  {
    page: "review",
    label: "Design review",
    sub: "Go through a design row by row and answer each",
    keywords: ["design review", "design reviews", "review a design", "anti-patterns", "assessment", "verdict"],
  },
  { page: "checklist", label: "Checklist", sub: "Tasks, questions and assumptions", keywords: ["checklist", "assumptions", "questions", "tasks"] },
  { page: "import", label: "Import code", sub: "Bring a codebase into the model", keywords: ["import"] },
];

/** Where a row leads. */
export type SearchTarget =
  | { to: "page"; page: string }
  | { to: "element" | "line" | "note" | "decision" | "comment" | "role"; id: string }
  | { to: "diagram"; key: string }
  | { to: "sticky"; diagram: string; id: string }
  | { to: "reference"; slug: string }
  | { to: "help"; id: string; heading: string }
  | { to: "file"; path: string; lines?: { from: number; to: number } }
  | { to: "attachment"; hash: string; name: string };

export interface SearchRow {
  /** Names the row among all of them: the row that the keyboard is on is kept by it. */
  id: string;
  testId: string;
  icon: string;
  label: string;
  /** `label` is not what it is called: it is a piece of a text, or stands in for a name that is missing. */
  unnamed?: true;
  /** The second line: where it is. */
  where: string;
  /** What it is, in words. */
  kind: string;
  /** Another place in the file of the row above it. */
  under?: true;
  target: SearchTarget;
}

export interface SearchGroup {
  id: string;
  title: string;
  rows: SearchRow[];
  /** How many match that have no row here. 0: each has one. Null: there can be some, and nobody knows how many. */
  more: number | null;
  /** How many match in all, with those that moved to the exact names; null where nobody knows. */
  total: number | null;
  /** How many `oneKind` has at most. */
  most: number;
}

const GROUP_TITLE = {
  exact: "Exactly this name",
  pinned: "Pinned",
  recent: "Last opened",
  pages: "Pages",
  elements: "Elements",
  lines: "Lines",
  diagrams: "Diagrams",
  flows: "Flows",
  others: "Other elements and lines",
  notes: "Notes",
  decisions: "Decisions",
  comments: "Comments",
  reference: "Reference notes",
  roles: "Roles",
  help: "Help",
  files: "Files",
} as const;
type GroupId = keyof typeof GROUP_TITLE;
/** The groups of what the page knows itself, of which `oneKind` always has everything. */
type PageKind = "pages" | "elements" | "lines" | "diagrams" | "flows";

/** What the server is asked for when a group stands alone. The files are asked for in their own way. */
const SERVER_KINDS = {
  others: ["element", "relationship"],
  notes: ["element", "relationship", "sticky"],
  decisions: ["decision"],
  comments: ["comment"],
  reference: ["reference"],
  roles: ["role"],
  help: ["doc"],
} as const satisfies Partial<Record<GroupId, readonly FindKind[]>>;
type ServerGroup = keyof typeof SERVER_KINDS;

/** What the server has to be asked for to have all of a group: its kinds, "files", or null when the page has it all. */
export const askedFor = (id: string): readonly FindKind[] | "files" | null => (id === "files" ? "files" : Object.hasOwn(SERVER_KINDS, id) ? SERVER_KINDS[id as ServerGroup] : null);

/** How many rows a group shows. Elements are what is looked for most. */
const SHOWN = 5;
const ELEMENTS_SHOWN = 10;

/** What the search looks at, built once for a state. */
export interface SearchIndex {
  state: AppState;
  pathOf(id: string): string;
  diagram(key: string): NamedDiagram | null;
  nameOf(id: string): string;
  lines: ReadonlyMap<string, Relationship>;
  /** The elements and lines whose note has one of the words, as the server compares them (`tokenize`). */
  noted(words: ReadonlySet<string>): ReadonlySet<string>;
  /** The icon of an element: `iconFor` of icons.tsx. */
  iconOf(kind: string, archType?: string): string;
}

export function searchIndex(state: AppState, iconOf: SearchIndex["iconOf"]): SearchIndex {
  const names = new Map(state.elements.map((e) => [e.id, e.name]));
  const lines = new Map(state.relationships.map((r) => [r.id, r]));
  /** By each word of a note. Made when it is first needed, which is not while somebody types. */
  let byWord: Map<string, string[]> | null = null;
  const noted = (words: ReadonlySet<string>): ReadonlySet<string> => {
    if (!byWord) {
      byWord = new Map();
      for (const { id, notes } of [...state.elements, ...state.relationships])
        for (const w of new Set(notes ? tokenize(notes) : [])) {
          const of = byWord.get(w);
          if (of) of.push(id);
          else byWord.set(w, [id]);
        }
    }
    return new Set([...words].flatMap((w) => byWord!.get(w) ?? []));
  };
  return { state, pathOf: pathNames(state.elements), diagram: diagramNames(state), nameOf: (id) => names.get(id) ?? id, lines, noted, iconOf };
}

/** Only what has a row is made into one: a large model has thousands of lines. */
const group = <T>(id: GroupId, things: readonly T[], rowOf: (thing: T) => SearchRow, max = SHOWN): SearchGroup[] =>
  things.length ? [{ id, title: GROUP_TITLE[id], rows: things.slice(0, max).map(rowOf), more: Math.max(0, things.length - max), total: things.length, most: Infinity }] : [];

const withTechnology = (kind: string, technologies: readonly string[]): string => (technologies.length ? `${kind} · ${technologies.join(", ")}` : kind);

function elementRow(index: SearchIndex, e: AppState["elements"][number]): SearchRow {
  const kind = withTechnology(KIND_LABEL[e.kind], e.technologies);
  return { id: `element:${e.id}`, testId: `result-${e.id}`, icon: index.iconOf(e.kind, e.archType), label: e.name, where: index.pathOf(e.id), kind, target: { to: "element", id: e.id } };
}

const endsOf = (index: SearchIndex, r: Relationship): string => `${index.nameOf(r.sourceId)} → ${index.nameOf(r.destinationId)}`;

const lineRow = (index: SearchIndex, r: Relationship): SearchRow => ({
  id: `line:${r.id}`,
  testId: `result-line-${r.id}`,
  icon: "line",
  label: r.description || "No label",
  ...(r.description ? {} : { unnamed: true }),
  where: endsOf(index, r),
  kind: withTechnology("Line", r.technologies),
  target: { to: "line", id: r.id },
});

const diagramRow = (d: NamedDiagram): SearchRow => ({
  id: `diagram:${d.key}`,
  testId: `result-${d.key}`,
  icon: d.level === "flow" ? "flows" : "layers",
  label: d.title,
  where: d.where,
  kind: d.level === "flow" ? "Flow" : `${d.c4 ? `${d.c4} · ` : ""}${LEVEL_LABEL[d.level]} diagram`,
  target: { to: "diagram", key: d.key },
});

const pageRow = (p: (typeof SEARCH_PAGES)[number]): SearchRow => ({
  id: `page:${p.page}`,
  testId: `result-page-${p.page}`,
  icon: "document",
  label: p.label,
  where: p.sub,
  kind: "Page",
  target: { to: "page", page: p.page },
});

/** Before anything is typed: the pinned diagrams, the ones opened last (not the one on screen, `here`), and the first elements. */
export function idleGroups(index: SearchIndex, recent: readonly string[], here: string | null): SearchGroup[] {
  const named = (keys: readonly string[]) => keys.flatMap((key) => index.diagram(key) ?? []);
  const { pinned, elements } = index.state;
  return [
    ...group("pinned", named(pinned), diagramRow, Infinity),
    ...group("recent", named(recent.filter((key) => key !== here && !pinned.includes(key))), diagramRow, Infinity),
    ...group("elements", elements.slice(0, ELEMENTS_SHOWN), (e) => elementRow(index, e), ELEMENTS_SHOWN),
  ];
}

/** The things that match, the best first and else in their own order: the text is a name, then it is in one, then in something else of it, then each of its words somewhere. */
function matching<T>(things: readonly T[], text: string, fieldsOf: (thing: T) => { names: readonly string[]; others: readonly string[] }): T[] {
  const words = text.split(/\s+/);
  const ranked: [T[], T[], T[], T[]] = [[], [], [], []];
  for (const thing of things) {
    const { names, others } = fieldsOf(thing);
    const has = (part: string) => (field: string) => field.toLowerCase().includes(part);
    if (names.some((name) => searched(name) === text)) ranked[0].push(thing);
    else if (names.some(has(text))) ranked[1].push(thing);
    else if (others.some(has(text))) ranked[2].push(thing);
    else if (words.length > 1 && words.every((w) => names.some(has(w)) || others.some(has(w)))) ranked[3].push(thing);
  }
  return ranked.flat();
}

/** What is typed, as the search compares it. */
export const searched = (typed: string): string => typed.trim().toLowerCase();

const elementsWith = (index: SearchIndex, t: string) => matching(index.state.elements, t, (e) => ({ names: [e.name], others: [e.description, ...e.technologies] }));
const linesWith = (index: SearchIndex, t: string) =>
  matching(index.state.relationships, t, (r) => ({ names: [r.description], others: [...r.technologies, index.nameOf(r.sourceId), index.nameOf(r.destinationId)] }));
const diagramsWith = ({ state, diagram }: SearchIndex, t: string): NamedDiagram[] =>
  matching(state.diagrams, t, (d) => ({ names: [d.title, d.label], others: [] })).flatMap(({ key }) => diagram(key) ?? []);
const flowsWith = ({ state, diagram }: SearchIndex, t: string): NamedDiagram[] => matching(state.flows, t, (f) => ({ names: [f.title], others: [] })).flatMap(({ key }) => diagram(key) ?? []);
const isPage = (p: (typeof SEARCH_PAGES)[number], t: string): boolean => p.label.toLowerCase().includes(t) || p.keywords.some((k) => k.includes(t));
const pagesWith = (t: string, hidePages: readonly string[]) => SEARCH_PAGES.filter((p) => !hidePages.includes(p.page) && (isPage(p, t) || (t.length > 2 && p.keywords.some((k) => t.includes(k)))));

/** One group of what the page knows, with as many rows as `max` says. */
function pageGroup(index: SearchIndex, id: PageKind, t: string, hidePages: readonly string[], max?: number): SearchGroup[] {
  if (id === "pages") return group(id, pagesWith(t, hidePages), pageRow, Infinity);
  if (id === "elements") return group(id, elementsWith(index, t), (e) => elementRow(index, e), max ?? ELEMENTS_SHOWN);
  if (id === "lines") return group(id, linesWith(index, t), (r) => lineRow(index, r), max);
  return group(id, id === "diagrams" ? diagramsWith(index, t) : flowsWith(index, t), diagramRow, max);
}

/** What a part of a word finds, from what the page has. `found`: the elements and lines that match, and of each whether it has a row or there is no room for it. */
export function instantGroups(index: SearchIndex, typed: string, hidePages: readonly string[]): { groups: SearchGroup[]; found: ReadonlyMap<string, boolean> } {
  const t = searched(typed);
  const [elements, lines] = [elementsWith(index, t), linesWith(index, t)];
  const pages = pageGroup(index, "pages", t, hidePages);
  // A name can hold the keyword of a page ("Fraud Check Client"): what has that name comes before it.
  const pagesFirst = pagesWith(t, hidePages).some((p) => isPage(p, t));
  return {
    groups: [
      ...(pagesFirst ? pages : []),
      ...group("elements", elements, (e) => elementRow(index, e), ELEMENTS_SHOWN),
      ...group("lines", lines, (r) => lineRow(index, r)),
      ...pageGroup(index, "diagrams", t, hidePages),
      ...pageGroup(index, "flows", t, hidePages),
      ...(pagesFirst ? [] : pages),
    ],
    found: new Map([...elements.map((e, i) => [e.id, i < ELEMENTS_SHOWN] as const), ...lines.map((r, i) => [r.id, i < SHOWN] as const)]),
  };
}

/** The first line of a note that has one of the words, without the marks of Markdown. The words are compared as the server does it (`tokenize`). */
function lineWith(note: string, words: ReadonlySet<string>): string | null {
  for (const line of note.split(/[\r\n]+/)) {
    const word = tokenize(line).find((w) => words.has(w));
    if (word === undefined) continue;
    const at = foldAccents(line).toLowerCase().indexOf(word);
    return plain(at > 80 ? `…${line.slice(at - 40)}` : line);
  }
  return null;
}

/** A piece of a text as one plain line. */
const plain = (text: string): string => withoutLineBreaks(inlineText(inlineMarkdown(text.trim().replace(/^(?:[-*>]|#{1,6}|\d+[.)]) /, "")))).slice(0, 300);
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const baseName = (path: string): string => path.split("/").pop() || path;

const FILE_KIND: Readonly<Record<FindFile["kind"], string>> = { code: "Code", doc: "Document", attachment: "Attached file" };

function fileRow(f: FindFile): SearchRow {
  const at = f.line === undefined ? "" : `:${f.line}`;
  const where = f.hash === undefined ? [`${f.name}${at}`, f.text] : [f.line === undefined ? f.title : `Line ${f.line}`, f.text];
  const id = `file:${f.hash ?? f.name}${at}`;
  return {
    id,
    testId: `result-${id}`,
    icon: f.kind === "code" ? "code" : "file",
    label: baseName(f.name),
    where: where.filter(Boolean).join(" · "),
    kind: FILE_KIND[f.kind],
    target: f.hash === undefined ? { to: "file", path: f.name, ...(f.line === undefined ? {} : { lines: { from: f.line, to: f.line } }) } : { to: "attachment", hash: f.hash, name: f.name },
  };
}

/** What the server found, as far as it has answered. */
export interface LaterAnswer {
  hits: readonly BmoFindHit[];
  /** How many there are of each kind, with those that are not among the hits. */
  counts: FindCounts;
  files: readonly FindFile[];
  /** How many files match, when that is more than `files` has. */
  allFiles?: number | undefined;
}

/** Several answers for one text as one, in the order in which the server would have sent them together. */
export function joined(answers: readonly Pick<LaterAnswer, "hits" | "counts">[]): Pick<LaterAnswer, "hits" | "counts"> {
  const hits = answers.flatMap((a) => a.hits);
  hits.sort((a, b) => b.score - a.score || FIND_KINDS.indexOf(a.kind) - FIND_KINDS.indexOf(b.kind) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { hits, counts: Object.assign({}, ...answers.map((a) => a.counts)) as FindCounts };
}

const hitsOf = (hits: readonly BmoFindHit[], kind: FindKind): number => hits.filter((h) => h.kind === kind).length;

/**
 * The kinds that have fewer hits in the answer than their group has room for, although there are more: a common word is in so many sections
 * of the help that little else is among the best. The server is asked for them once more, without the others.
 */
export const tooFew = ({ hits, counts }: Pick<LaterAnswer, "hits" | "counts">): FindKind[] => FIND_KINDS.filter((kind) => hitsOf(hits, kind) < Math.min(SHOWN, counts[kind] ?? 0));

/** An answer with the hits of some kinds from another one, which was asked for those alone. */
export const withMore = (answer: Pick<LaterAnswer, "hits" | "counts">, of: Pick<LaterAnswer, "hits" | "counts">): Pick<LaterAnswer, "hits" | "counts"> =>
  joined([{ hits: answer.hits.filter((h) => of.counts[h.kind] === undefined), counts: answer.counts }, of]);

/** Whether every hit of these kinds is in the answer. */
const hasAll = ({ hits, counts }: LaterAnswer, kinds: readonly FindKind[]): boolean => kinds.every((kind) => hitsOf(hits, kind) >= (counts[kind] ?? 0));

/** The answer has everything of this group, so the server need not be asked for it alone. */
export function answersFor(id: string, answer: LaterAnswer): boolean {
  const asked = askedFor(id);
  if (asked === "files") return answer.allFiles === undefined && answer.files.every((f) => f.places === undefined);
  return !asked || hasAll(answer, asked);
}

interface ServerRows {
  rows: SearchRow[];
  /** Null: more can match, and nobody knows how many. */
  total: number | null;
  /** There is something of it that has no row. */
  others: boolean;
  most: number;
}

/**
 * The rows of the server's answers. `found`: what `instantGroups` found already. `shows`: the kinds whose place this person can open.
 * `alone`: the group stands by itself, so a note is a row also when the thing it is on is one in another group. `done`: the answer is whole.
 */
function serverRows(
  index: SearchIndex,
  typed: string,
  answer: LaterAnswer,
  found: ReadonlyMap<string, boolean>,
  shows: { roles: boolean; reference: boolean },
  { alone, done }: { alone: boolean; done: boolean },
): Record<ServerGroup, ServerRows> {
  const words = new Set(tokenize(typed));
  const { state } = index;
  const rows: Record<ServerGroup, SearchRow[]> = { others: [], notes: [], decisions: [], comments: [], reference: [], roles: [], help: [] };
  const elements = new Map(state.elements.map((e) => [e.id, e]));
  /** The note of an element or a line, by the line of it that has one of the words. */
  const noteRow = (id: string): SearchRow | null => {
    const e = elements.get(id);
    const r = e ? undefined : index.lines.get(id);
    const note = e || r ? lineWith((e ?? r)!.notes, words) : null;
    if (note === null) return null;
    return {
      id: `note:${id}`,
      testId: `result-note-${id}`,
      icon: "note",
      label: note,
      unnamed: true,
      where: `On ${e ? e.name : endsOf(index, r!)}`,
      kind: "Note",
      target: { to: "note", id },
    };
  };
  const noted = new Set(index.noted(words));
  /** The notes that no row stands for yet. */
  const waiting = new Set([...noted].filter((id) => alone || !found.get(id)));
  for (const h of answer.hits) {
    const text = plain(h.snippet);
    switch (h.kind) {
      case "element":
      case "relationship": {
        const e = h.kind === "element" ? elements.get(h.id) : undefined;
        const r = h.kind === "relationship" ? index.lines.get(h.id) : undefined;
        if (!e && !r) break; // the page shows an older state than the answer
        const note = noted.has(h.id) ? noteRow(h.id) : null;
        // One that matches by itself and has no row is counted there, but nobody knows of its note.
        if (note) {
          if (waiting.delete(h.id)) rows.notes.push(note);
        } else if (!found.has(h.id)) rows.others.push(e ? elementRow(index, e) : lineRow(index, r!));
        break;
      }
      case "sticky":
        if (h.target?.to !== "sticky") break;
        rows.notes.push({
          id: `sticky:${h.target.diagram}/${h.id}`,
          testId: `result-sticky-${h.id}`,
          icon: "note",
          label: text,
          unnamed: true,
          where: capital(h.title.replace(/^Sticky note /, "")),
          kind: "Sticky note",
          target: { to: "sticky", diagram: h.target.diagram, id: h.id },
        });
        break;
      case "decision": {
        const d = state.decisions.find((x) => x.id === h.id);
        const label = d?.title ?? h.title;
        const where = `Decision ${h.id}${d ? `, ${DECISION_STATUS_LABEL[d.status].toLowerCase()}` : ""}`;
        rows.decisions.push({ id: `decision:${h.id}`, testId: `result-decision-${h.id}`, icon: "decision", label, where, kind: "Decision", target: { to: "decision", id: h.id } });
        break;
      }
      case "comment":
        rows.comments.push({
          id: `comment:${h.id}`,
          testId: `result-comment-${h.id}`,
          icon: "comment",
          label: text,
          unnamed: true,
          where: capital(h.title),
          kind: "Comment",
          target: { to: "comment", id: h.id },
        });
        break;
      case "reference":
        rows.reference.push({
          id: `reference:${h.id}`,
          testId: `result-reference-${h.id}`,
          icon: "book",
          label: h.title,
          where: text || "Reference notes",
          kind: "Reference note",
          target: { to: "reference", slug: h.id },
        });
        break;
      case "role":
        rows.roles.push({
          id: `role:${h.id}`,
          testId: `result-role-${h.id}`,
          icon: "people",
          label: h.title.replace(/^Role /, ""),
          where: "People and permissions",
          kind: "Role",
          target: { to: "role", id: h.id },
        });
        break;
      case "doc": {
        const [file] = h.id.split("#");
        rows.help.push({
          id: `help:${h.id}`,
          testId: `result-help-${h.id}`,
          icon: "help",
          label: plain(h.title),
          where: [file === "cli" ? "Command" : file, text].filter(Boolean).join(" · "),
          kind: "Help",
          target: { to: "help", id: h.id, heading: h.title },
        });
        break;
      }
      default: {
        const unknown: never = h.kind;
        return unknown;
      }
    }
  }
  // A note that is not among the server's best is known to the page all the same.
  if (alone && done) rows.notes.push(...[...waiting].flatMap((id) => noteRow(id) ?? []));
  const { counts } = answer;
  // The server puts the best match first, which need not be the one with exactly this name: that one is never among those left out.
  const isIt = isCalled(typed);
  const of = (id: ServerGroup, total: number | null, more: { others?: boolean; most?: number } = {}): ServerRows => ({
    rows: [...rows[id].filter(isIt), ...rows[id].filter((r) => !isIt(r))],
    total,
    others: more.others ?? (total ?? 0) > rows[id].length,
    most: more.most ?? FIND_KIND_MAX,
  });
  const one = (id: ServerGroup, shown = true): ServerRows => {
    const [kind] = SERVER_KINDS[id];
    if (!shown) rows[id] = [];
    return of(id, shown ? (hasAll(answer, [kind]) ? rows[id].length : (counts[kind] ?? 0)) : 0);
  };
  const stuck = rows.notes.filter((r) => r.target.to === "sticky").length;
  const stickies = hasAll(answer, ["sticky"]) ? stuck : (counts.sticky ?? 0);
  const answered = Object.keys(counts).length > 0;
  const known = hasAll(answer, SERVER_KINDS.others);
  // More of them match than the page knows of by itself, so some of those are others.
  const unknown = !known && (counts.element ?? 0) + (counts.relationship ?? 0) > new Set([...found.keys(), ...noted]).size;
  return {
    others: of("others", known ? rows.others.length : null, { others: unknown }),
    notes: of("notes", noted.size + stickies, {
      others: answered && waiting.size + stickies > stuck,
      most: noted.size + FIND_KIND_MAX,
    }),
    decisions: one("decisions"),
    comments: one("comments"),
    reference: one("reference", shows.reference),
    roles: one("roles", shows.roles),
    help: one("help"),
  };
}

const fileOf = (f: FindFile): string => f.hash ?? f.name;

/** The groups of the server's answers. `found`: what `instantGroups` found already. `shows`: the kinds whose place this person can open. */
export function laterGroups(index: SearchIndex, typed: string, answer: LaterAnswer, found: ReadonlyMap<string, boolean>, shows: { roles: boolean; reference: boolean }): SearchGroup[] {
  const of = serverRows(index, typed, answer, found, shows, { alone: false, done: true });
  const groups = (Object.keys(SERVER_KINDS) as ServerGroup[]).flatMap((id): SearchGroup[] => {
    const { rows, total, others, most } = of[id];
    if (!rows.length && !others) return [];
    const shown = rows.slice(0, SHOWN);
    return [{ id, title: GROUP_TITLE[id], rows: shown, more: total === null ? null : total - shown.length, total, most }];
  });
  const { files, allFiles } = answer;
  const listed = new Set(files.map(fileOf)).size;
  const total = allFiles ?? listed;
  const more = total > listed ? total - listed : files.some((f) => f.places !== undefined) ? null : 0;
  return [...groups, ...(files.length ? [{ id: "files", title: GROUP_TITLE.files, rows: files.map(fileRow), more, total, most: FIND_FILES_MAX }] : [])];
}

const number = (n: number): string => n.toLocaleString("en-US");

/** What the button beside the heading of a group says, or null: each thing of it is on screen. It says "all" only when all of them can be shown. */
export function showAll({ more, total, most }: SearchGroup): string | null {
  if (more === 0) return null;
  if (more === null || total === null) return "Show all";
  return total > most ? `Show ${number(most)} of ${number(total)}` : `Show all ${number(total)}`;
}

/** Everything of one kind, behind that button. */
export interface OneKind {
  title: string;
  rows: SearchRow[];
  /** What it is and how many there are. */
  heading: string;
  /** Not even this is all. */
  cut: boolean;
}

/**
 * Each file once, its places below each other: the first row names it, the others stand under that one. `places` is said where it is more
 * than are listed.
 */
function fileRows(files: readonly FindFile[]): SearchRow[] {
  const byFile = new Map<string, FindFile[]>();
  for (const f of files) byFile.set(fileOf(f), [...(byFile.get(fileOf(f)) ?? []), f]);
  return [...byFile.values()].flatMap((of) =>
    of
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
      .map((f, i): SearchRow => {
        const row = fileRow(f);
        if (i) return { ...row, under: true, where: `Line ${f.line} · ${f.text}` };
        return f.places === undefined ? row : { ...row, kind: `${row.kind} · ${of.length} of ${number(f.places)} places` };
      }),
  );
}

/**
 * Everything of the group `id`. `answer`: what the server found when it was asked for that kind alone (or an answer that has all of it,
 * `answersFor`). Not `done`: it is still to come, and what there is of it is shown without a number.
 */
export function oneKind(index: SearchIndex, typed: string, id: string, answer: LaterAnswer, done: boolean, shows: { roles: boolean; reference: boolean }, hidePages: readonly string[]): OneKind {
  const title = GROUP_TITLE[id as GroupId];
  const of = (rows: SearchRow[], listed: number, total: number | null): OneKind => {
    const cut = total === null || total > listed;
    const first = `the first ${number(listed)}${total === null ? "" : ` of ${number(total)}`}`;
    return { title, rows, heading: !done || !listed ? title : `${title}, ${cut ? first : number(listed)}`, cut };
  };
  if (id === "files") {
    const listed = new Set(answer.files.map(fileOf)).size;
    const isIt = isCalled(typed);
    const rows = fileRows(answer.files);
    return of([...rows.filter(isIt), ...rows.filter((r) => !isIt(r))], listed, answer.allFiles ?? listed);
  }
  if (askedFor(id)) {
    const { rows, total } = serverRows(index, typed, answer, instantGroups(index, typed, hidePages).found, shows, { alone: true, done })[id as ServerGroup];
    return of(rows, rows.length, total);
  }
  const rows = pageGroup(index, id as PageKind, searched(typed), hidePages, Infinity)[0]?.rows ?? [];
  return of(rows, rows.length, rows.length);
}

/** Whether a row is called exactly what was typed. */
const isCalled = (typed: string): ((r: SearchRow) => boolean) => {
  const t = searched(typed);
  return (r) => !r.unnamed && searched(r.label) === t;
};

/**
 * What is called exactly what was typed, of all `groups` together and in their order, as a group above them; none of these rows stands in its
 * own group any more. A group of which no row is left stays for its button when more match.
 */
export function exactFirst(groups: readonly SearchGroup[], typed: string): SearchGroup[] {
  const isIt = isCalled(typed);
  const exact = groups.flatMap((g) => g.rows.filter(isIt));
  if (!exact.length) return [...groups];
  const others = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !isIt(r)) }));
  return [{ id: "exact", title: GROUP_TITLE.exact, rows: exact, more: 0, total: exact.length, most: Infinity }, ...others.filter((g) => g.rows.length || g.more !== 0)];
}

/** Why there is no row. `partial`: the role of the person has a "Cannot see" list, so dp does not say that there is nothing. `exported`: a static export asks no server. */
export const noRows = (typed: string, partial: boolean, exported = false): string =>
  typed.trim()
    ? `Nothing ${partial ? "that you can see " : ""}matches “${typed.trim()}”.${exported ? " In an export the search looks at elements, lines, diagrams, flows and pages, not in notes, decisions or files." : ""}`
    : partial
      ? "There is nothing in this model that you can see."
      : "This model is empty.";

/** Why a kind that stands alone has no row. */
export const noneOf = ({ title, cut }: OneKind, typed: string, partial: boolean): string =>
  `Nothing ${partial ? "that you can see " : ""}under “${title}” matches “${typed.trim()}”${cut ? `, as far as the best ${number(FIND_KIND_MAX)} matches go` : ""}.`;

/** What a screen reader hears of the groups. The buttons are no rows, so it says that there are some. */
export const saidOfGroups = (groups: readonly SearchGroup[]): string =>
  `${plural(rowsIn(groups), "result")}${groups.some((g) => showAll(g)) ? ". The Tab key leads to buttons that show all of a kind" : ""}`;
export const rowsIn = (groups: readonly SearchGroup[]): number => groups.reduce((n, g) => n + g.rows.length, 0);
