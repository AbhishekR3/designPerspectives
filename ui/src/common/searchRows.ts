/**
 * What the search (Ctrl/Cmd+K, CAN-14) shows, as rows in groups: what each row says, where it leads, and in which order. Pure: no React, no DOM.
 *
 * What a part of a word finds comes from the state of the page, at once (`instantGroups`): pages, elements, lines, diagrams and flows.
 * The server's answers come later (`laterGroups`) and add groups below those. What is called exactly what was typed goes above all of them
 * (`exactFirst`), also when it comes later: that is the one thing that moves the rows on screen, and the page keeps them in place for a
 * person who went to one of them.
 */

import { inlineMarkdown, inlineText } from "../../../src/shared/markdown.js";
import { withoutLineBreaks } from "../../../src/shared/text.js";
import { foldAccents, tokenize } from "../../../src/shared/words.js";
import { DECISION_STATUS_LABEL, type AppState, type BmoFindHit, type FindFile, type Relationship } from "../../../src/shared/types.js";
import { KIND_LABEL, LEVEL_LABEL } from "../types.js";
import { diagramNames, pathNames, type NamedDiagram } from "./diagramNames.js";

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
  target: SearchTarget;
}

export interface SearchGroup {
  id: string;
  title: string;
  rows: SearchRow[];
  /** How many more match; 0 where there are none, or where nobody knows how many. */
  more: number;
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
  /** The icon of an element: `iconFor` of icons.tsx. */
  iconOf(kind: string, archType?: string): string;
}

export function searchIndex(state: AppState, iconOf: SearchIndex["iconOf"]): SearchIndex {
  const names = new Map(state.elements.map((e) => [e.id, e.name]));
  const lines = new Map(state.relationships.map((r) => [r.id, r]));
  return { state, pathOf: pathNames(state.elements), diagram: diagramNames(state), nameOf: (id) => names.get(id) ?? id, lines, iconOf };
}

const group = (id: GroupId, rows: readonly SearchRow[], max = SHOWN, counted = true): SearchGroup[] =>
  rows.length ? [{ id, title: GROUP_TITLE[id], rows: rows.slice(0, max), more: counted ? Math.max(0, rows.length - max) : 0 }] : [];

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
  const rowOf = (key: string): SearchRow[] => {
    const d = index.diagram(key);
    return d ? [diagramRow(d)] : [];
  };
  const { pinned, elements } = index.state;
  return [
    ...group("pinned", pinned.flatMap(rowOf), pinned.length),
    ...group("recent", recent.filter((key) => key !== here && !pinned.includes(key)).flatMap(rowOf), recent.length),
    ...group(
      "elements",
      elements.slice(0, ELEMENTS_SHOWN).map((e) => elementRow(index, e)),
      ELEMENTS_SHOWN,
    ),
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

/** What a part of a word finds, from what the page has. `found`: the elements and lines that match, and of each whether it has a row or there is no room for it. */
export function instantGroups(index: SearchIndex, typed: string, hidePages: readonly string[]): { groups: SearchGroup[]; found: ReadonlyMap<string, boolean> } {
  const t = searched(typed);
  const { state } = index;
  const isPage = (p: (typeof SEARCH_PAGES)[number]) => p.label.toLowerCase().includes(t) || p.keywords.some((k) => k.includes(t));
  const pages = SEARCH_PAGES.filter((p) => !hidePages.includes(p.page) && (isPage(p) || (t.length > 2 && p.keywords.some((k) => t.includes(k)))));
  const pageGroup = group("pages", pages.map(pageRow), pages.length);
  // A name can hold the keyword of a page ("Fraud Check Client"): what has that name comes before it.
  const pagesFirst = pages.some(isPage);
  const elements = matching(state.elements, t, (e) => ({ names: [e.name], others: [e.description, ...e.technologies] }));
  const lines = matching(state.relationships, t, (r) => ({ names: [r.description], others: [...r.technologies, index.nameOf(r.sourceId), index.nameOf(r.destinationId)] }));
  const diagrams = matching(state.diagrams, t, (d) => ({ names: [d.title, d.label], others: [] }));
  const flows = matching(state.flows, t, (f) => ({ names: [f.title], others: [] }));
  const named = (list: readonly { key: string }[]) => list.flatMap(({ key }) => index.diagram(key) ?? []).map(diagramRow);
  return {
    groups: [
      ...(pagesFirst ? pageGroup : []),
      ...group(
        "elements",
        elements.map((e) => elementRow(index, e)),
        ELEMENTS_SHOWN,
      ),
      ...group(
        "lines",
        lines.map((r) => lineRow(index, r)),
      ),
      ...group("diagrams", named(diagrams)),
      ...group("flows", named(flows)),
      ...(pagesFirst ? [] : pageGroup),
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
  /** The hits are all there are, so what is not shown of them can be counted. */
  all: boolean;
  files: readonly FindFile[];
}

/** The groups of the server's answers. `found`: what `instantGroups` found already. `shows`: the kinds whose place this person can open. */
export function laterGroups(index: SearchIndex, typed: string, answer: LaterAnswer, found: ReadonlyMap<string, boolean>, shows: { roles: boolean; reference: boolean }): SearchGroup[] {
  const words = new Set(tokenize(typed));
  const { state } = index;
  const rows: Record<"others" | "notes" | "decisions" | "comments" | "reference" | "roles" | "help", SearchRow[]> = {
    others: [],
    notes: [],
    decisions: [],
    comments: [],
    reference: [],
    roles: [],
    help: [],
  };
  const elements = new Map(state.elements.map((e) => [e.id, e]));
  for (const h of answer.hits) {
    const text = plain(h.snippet);
    switch (h.kind) {
      case "element":
      case "relationship": {
        if (found.get(h.id)) break;
        const e = h.kind === "element" ? elements.get(h.id) : undefined;
        const r = h.kind === "relationship" ? index.lines.get(h.id) : undefined;
        const row = e ? elementRow(index, e) : r ? lineRow(index, r) : null;
        if (!row) break; // the page shows an older state than the answer
        const note = lineWith((e ?? r)!.notes, words);
        // One that matches by itself and has no row is counted there, but nobody knows of its note.
        if (note === null && !found.has(h.id)) rows.others.push(row);
        else if (note !== null)
          rows.notes.push({
            id: `note:${h.id}`,
            testId: `result-note-${h.id}`,
            icon: "note",
            label: note,
            unnamed: true,
            where: `On ${e ? e.name : endsOf(index, r!)}`,
            kind: "Note",
            target: { to: "note", id: h.id },
          });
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
        if (shows.reference)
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
        if (shows.roles)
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
  // The server puts the best match first, which need not be the one with exactly this name: that one is never among those left out.
  const isIt = isCalled(typed);
  const of = (id: keyof typeof rows) => group(id, [...rows[id].filter(isIt), ...rows[id].filter((r) => !isIt(r))], SHOWN, answer.all);
  return [...of("others"), ...of("notes"), ...of("decisions"), ...of("comments"), ...of("reference"), ...of("roles"), ...of("help"), ...group("files", answer.files.map(fileRow), answer.files.length)];
}

/** Whether a row is called exactly what was typed. */
const isCalled = (typed: string): ((r: SearchRow) => boolean) => {
  const t = searched(typed);
  return (r) => !r.unnamed && searched(r.label) === t;
};

/**
 * What is called exactly what was typed, of all `groups` together and in their order, as a group above them; none of these rows stands in its
 * own group any more. A group of which no row is left still says how many more match.
 */
export function exactFirst(groups: readonly SearchGroup[], typed: string): SearchGroup[] {
  const isIt = isCalled(typed);
  const exact = groups.flatMap((g) => g.rows.filter(isIt));
  if (!exact.length) return [...groups];
  const others = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !isIt(r)) }));
  return [{ id: "exact", title: GROUP_TITLE.exact, rows: exact, more: 0 }, ...others.filter((g) => g.rows.length || g.more)];
}

/** Why there is no row. `partial`: the role of the person has a "Cannot see" list, so dp does not say that there is nothing. `exported`: a static export asks no server. */
export const noRows = (typed: string, partial: boolean, exported = false): string =>
  typed.trim()
    ? `Nothing ${partial ? "that you can see " : ""}matches “${typed.trim()}”.${exported ? " In an export the search looks at elements, lines, diagrams, flows and pages, not in notes, decisions or files." : ""}`
    : partial
      ? "There is nothing in this model that you can see."
      : "This model is empty.";
