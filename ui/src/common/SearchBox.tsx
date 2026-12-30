import { useState } from "react";
import { useModalBehavior } from "../panels/formParts";
import { Icon, iconFor } from "./icons";
import { KIND_LABEL, LEVEL_LABEL, type AppState } from "../types";
import { EmptyNote } from "./Empty";

/** Ctrl/Cmd+K: find an object or a diagram by name, description or technology. A modal dialog: focus stays inside and returns on close (useModalBehavior). */
/** Pages of the app that a search finds by name or keyword (picking one opens it). */
export const SEARCH_PAGES: { page: string; label: string; sub: string; keywords: string[] }[] = [
  { page: "decisions", label: "Decisions", sub: "Page · architecture decision records (ADRs)", keywords: ["decisions", "decision", "adr", "adrs", "architecture decision record", "records"] },
  { page: "reference", label: "Reference notes", sub: "Page · patterns and anti-patterns", keywords: ["reference", "notes", "patterns", "anti-patterns", "library"] },
  {
    page: "model",
    label: "Model",
    sub: "Page · elements, lines, technologies and flows as tables",
    keywords: ["model", "table", "tables", "list", "elements", "lines", "technologies", "flows", "no description", "no technology"],
  },
  { page: "notes", label: "Notes", sub: "Page · every note and sticky note", keywords: ["notes", "stickies", "sticky"] },
  {
    page: "access",
    label: "Data access",
    sub: "Page · who creates, reads, updates and deletes which data",
    keywords: ["data access", "access", "crud", "create read update delete", "sensitive", "who can"],
  },
  {
    page: "findings",
    label: "Findings",
    sub: "Page · what dp found that needs a look",
    keywords: ["findings", "finding", "warnings", "problems", "check", "acknowledge", "bottleneck"],
  },
  {
    page: "rules",
    label: "Rules",
    sub: "Page · which checks run, how serious each is, and its limits",
    keywords: ["rules", "rule", "presets", "c4 basics", "microservices", "event-driven", "security basics", "layers", "checks", "severity", "limits", "switch off"],
  },
  {
    page: "metrics",
    label: "Metrics",
    sub: "Page · coupling, instability and cycles",
    keywords: ["metrics", "metric", "coupling", "instability", "cycle", "cycles", "afferent", "efferent", "depends"],
  },
  {
    page: "characteristics",
    label: "Characteristics",
    sub: "Page · needed and current stars of each part",
    keywords: ["characteristics", "characteristic", "stars", "rating", "ratings", "needed", "gap", "qualities", "quality", "ilities"],
  },
  {
    page: "review",
    label: "Design review",
    sub: "Page · go through a design row by row and answer each",
    keywords: ["design review", "design reviews", "review a design", "anti-patterns", "assessment", "verdict"],
  },
  { page: "checklist", label: "Checklist", sub: "Tasks, questions and assumptions", keywords: ["checklist", "assumptions", "questions", "tasks"] },
  { page: "import", label: "Import code", sub: "Page · bring a codebase into the model", keywords: ["import"] },
];

export function SearchBox({
  state,
  onClose,
  onPick,
  onOpen,
  onPickPage,
  hidePages = [],
}: {
  state: AppState;
  onClose(): void;
  onPick(id: string): void;
  onOpen(key: string): void;
  /** Open a page (see `SEARCH_PAGES`). */
  onPickPage(page: string): void;
  /** Pages not offered here (e.g. the reference notes in a static export that has none). */
  hidePages?: readonly string[];
}) {
  const box = useModalBehavior(onClose);
  const [q, setQ] = useState("");
  const [cur, setCur] = useState(0);
  const t = q.trim().toLowerCase();
  const els = state.elements
    .filter((e) => !t || e.name.toLowerCase().includes(t) || e.description.toLowerCase().includes(t) || e.technologies.some((x) => x.toLowerCase().includes(t)))
    .slice(0, 10)
    .map((e) => ({ type: "el" as const, id: e.id, label: e.name, sub: `${KIND_LABEL[e.kind]}${e.technologies.length ? ` · ${e.technologies.join(", ")}` : ""}`, icon: iconFor(e.kind, e.archType) }));
  const ds = state.diagrams
    .filter((d) => t && (d.title.toLowerCase().includes(t) || d.label.toLowerCase().includes(t)))
    .slice(0, 5)
    .map((d) => ({ type: "d" as const, id: d.key, label: d.title, sub: `${d.c4 ? `${d.c4} · ` : ""}${LEVEL_LABEL[d.level]} diagram`, icon: "layers" }));
  const pages = SEARCH_PAGES.filter((p) => t && !hidePages.includes(p.page) && (p.label.toLowerCase().includes(t) || p.keywords.some((k) => k.includes(t) || (t.length > 2 && t.includes(k))))).map(
    (p) => ({
      type: "page" as const,
      id: p.page,
      label: p.label,
      sub: p.sub,
      icon: "document",
    }),
  );
  const items = [...pages, ...els, ...ds];
  const pick = (i: number) => {
    const it = items[i];
    if (!it) return;
    if (it.type === "page") onPickPage(it.id);
    else if (it.type === "el") onPick(it.id);
    else onOpen(it.id);
  };
  return (
    <div className="modal-backdrop top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search" tabIndex={-1} ref={box}>
        <div className="search-input">
          <Icon name="search" />
          <input
            autoFocus
            value={q}
            placeholder="Find an object, diagram or page…"
            onChange={(e) => {
              setQ(e.target.value);
              setCur(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") setCur(Math.min(items.length - 1, cur + 1));
              else if (e.key === "ArrowUp") setCur(Math.max(0, cur - 1));
              else if (e.key === "Enter") pick(cur);
              else return;
              e.preventDefault();
            }}
            data-testid="search-input"
          />
        </div>
        <ul className="search-results">
          {items.map((it, i) => (
            <li key={`${it.type}-${it.id}`}>
              <button
                className={i === cur ? "on" : ""}
                onMouseEnter={() => setCur(i)}
                onClick={() => pick(i)}
                title={`${it.label}: ${it.sub}`}
                data-testid={it.type === "page" ? `result-page-${it.id}` : `result-${it.id}`}
              >
                <Icon name={it.icon} size={15} />
                <span className="truncate">{it.label}</span>
                <span className="muted small truncate">{it.sub}</span>
              </button>
            </li>
          ))}
          {items.length === 0 && (
            <EmptyNote as="li" pad testId="search-empty">
              {t ? `Nothing matches “${q.trim()}”.` : "This model is empty."}
            </EmptyNote>
          )}
        </ul>
      </div>
    </div>
  );
}
