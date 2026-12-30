/**
 * Model (MOD-22): a page over the diagram with the elements, lines, technologies and flows of the version shown as tables that can be
 * sorted, searched and filtered. A name, a description, a technology or an owner is changed in its cell, one at a time. Made from the state
 * alone (common/modelTables.ts), so it asks the server for nothing. Each table has its own address: `p=model`, `p=model/lines`, ...
 */

import { useContext, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { needsTechnology } from "../../../src/shared/emptyFields";
import { SettledContext } from "../common/chosen";
import { Nothing, TagsCell, TextCell } from "../common/EditCell";
import { EmptyNote, EmptyPage } from "../common/Empty";
import { Icon } from "../common/icons";
import {
  elementFilters,
  elementRows,
  emptyTable,
  flowRows,
  followed,
  found,
  FRESH_VIEW,
  lineFilters,
  lineRows,
  MODEL_TABS,
  modelPage,
  orderOf,
  placed,
  ROW_WORD,
  TAB_LABEL,
  tabOfPage,
  technologyRows,
  type ElementRow,
  type FilterId,
  type Filters,
  type FlowRow,
  type LineRow,
  type ModelTab,
  type TechnologyRow,
  type View,
  type Views,
} from "../common/modelTables";
import { plural } from "../common/plural";
import { SaidLater } from "../common/SaidLater";
import { nextSort, sortedBy, sortSaid } from "../common/tableSort";
import { Technologies, TechName } from "../common/TechLogo";
import { usePageEscape } from "../common/usePageEscape";
import { VisibleOnly } from "../common/Visibility";
import { KIND_LABEL, type AppState, type ChangesResponse } from "../types";

/** Rows shown before "Show all". */
const SHOWN = 100;
const NO_FILTERS: Filters = { filters: [], note: null };

interface Props {
  state: AppState;
  /** What changed since the version compared with; null when nothing is compared. */
  changes: ChangesResponse | null;
  /** The address of the page: "model" or "model/<tab>". */
  page: string;
  /** How each table was looked at last. The app holds it, so that Back to the page finds it as it was. */
  kept: { current: Views };
  onPage(page: string): void;
  /** Another tab as a step of its own: Back returns to the row that led there. */
  onFollow(page: string): void;
  onClose(): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  onDependencies(id: string): void;
  onRename(id: string, name: string): Promise<boolean>;
  onElement(id: string, patch: { description: string } | { technology: string[] } | { owner: string }): Promise<boolean>;
  onLine(id: string, patch: { description: string } | { technology: string[] }): Promise<boolean>;
}

export function ModelPage(props: Props) {
  const { state, changes, page, kept, onPage, onFollow, onClose, onReveal, onOpenDiagram, onDependencies, onRename, onElement, onLine } = props;
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const tab = tabOfPage(page);
  // A field in a cell takes the key itself.
  usePageEscape(root, onClose, { button: '[data-testid="model-btn"]', not: "[data-own-escape]" });

  const elements = useMemo(() => elementRows(state), [state]);
  const lines = useMemo(() => lineRows(state), [state]);
  const technologies = useMemo(() => technologyRows(state), [state]);
  const flows = useMemo(() => flowRows(state), [state]);
  const elementsBy = useMemo(() => elementFilters(state, elements, changes), [state, elements, changes]);
  const linesBy = useMemo(() => lineFilters(state, lines, changes), [state, lines, changes]);
  const count: Record<ModelTab, number> = { elements: elements.length, lines: lines.length, technologies: technologies.length, flows: flows.length };

  const onTabKey = (e: KeyboardEvent) => {
    const at = MODEL_TABS.indexOf(tab);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? MODEL_TABS.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = MODEL_TABS[(to + MODEL_TABS.length) % MODEL_TABS.length]!;
    onPage(modelPage(next));
    tabs.current?.querySelector<HTMLElement>(`[data-testid="model-tab-${next}"]`)?.focus();
  };

  const [views, setViews] = useState(kept.current);
  useEffect(() => {
    kept.current = views;
  }, [kept, views]);
  const setView = (of: ModelTab, patch: Partial<View>) => setViews((v) => ({ ...v, [of]: { ...v[of], ...patch } }));
  /** A technology was pressed: the table that opens has it as its one filter, which gets the focus. */
  const [arrived, setArrived] = useState(false);
  const withTechnology = (of: "elements" | "lines", technology: string) => {
    setViews((v) => ({ ...v, [of]: { ...FRESH_VIEW, technology } }));
    setArrived(true);
    onFollow(modelPage(of));
  };

  const canEdit = !state.readOnly;
  const shared = { version: `${state.model.ref}|${state.compare?.against ?? ""}`, partial: !!state.partial, arrived, onArrived: () => setArrived(false) };
  const tableOf = (of: ModelTab) => ({ ...shared, tab: of, view: views[of], onView: (patch: Partial<View>) => setView(of, patch) });
  const table: Record<ModelTab, () => ReactNode> = {
    elements: () => (
      <Table<ElementRow>
        key={`elements|${shared.version}`}
        {...tableOf("elements")}
        rows={elements}
        filters={elementsBy}
        texts={({ element: e, inside, owner }) => [e.name, e.description, e.technology, owner, inside]}
        technologies={(r) => r.element.technologies}
        columns={elementColumns({ canEdit, known: state.technologies, onReveal, onDependencies, onRename, onElement })}
      />
    ),
    lines: () => (
      <Table<LineRow>
        key={`lines|${shared.version}`}
        {...tableOf("lines")}
        rows={lines}
        filters={linesBy}
        texts={({ line, from, to }) => [line.description, line.technology, from, to]}
        technologies={(r) => r.line.technologies}
        columns={lineColumns({ canEdit, known: state.technologies, onReveal, onLine })}
      />
    ),
    technologies: () => (
      <Table<TechnologyRow>
        key={`technologies|${shared.version}`}
        {...tableOf("technologies")}
        rows={technologies}
        filters={NO_FILTERS}
        texts={(r) => [r.id]}
        columns={technologyColumns(withTechnology)}
      />
    ),
    flows: () => (
      <Table<FlowRow>
        key={`flows|${shared.version}`}
        {...tableOf("flows")}
        rows={flows}
        filters={NO_FILTERS}
        texts={(r) => [r.title, r.description, ...r.names]}
        columns={flowColumns(onOpenDiagram)}
      />
    ),
  };

  return (
    <div ref={root} className="page" data-testid="model-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="model-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>Model</h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <VisibleOnly on={!!state.partial} />
      </header>
      <div className="notes-body-wrap metrics-wrap model-wrap">
        <div className="tabbar" role="tablist" aria-label="Model" ref={tabs} onKeyDown={onTabKey}>
          {MODEL_TABS.map((t) => (
            <button
              key={t}
              id={`model-tab-${t}`}
              role="tab"
              aria-selected={tab === t}
              aria-controls="model-panel"
              tabIndex={tab === t ? 0 : -1}
              className={`ghost tab${tab === t ? " on" : ""}`}
              onClick={() => onPage(modelPage(t))}
              data-testid={`model-tab-${t}`}
            >
              {TAB_LABEL[t]} <span className="count">{count[t]}</span>
            </button>
          ))}
        </div>
        <div id="model-panel" role="tabpanel" aria-labelledby={`model-tab-${tab}`}>
          {table[tab]()}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ one table

interface Column<Row> {
  id: string;
  label: string;
  /** What it is sorted by: a text from A, a number from the highest. */
  text?: (row: Row) => string | null;
  number?: (row: Row) => number;
  cell(row: Row): ReactNode;
}

interface TableProps<Row> {
  tab: ModelTab;
  rows: readonly Row[];
  /** The first one names the row. */
  columns: readonly Column<Row>[];
  filters: Filters;
  /** What the search looks in. */
  texts(row: Row): (string | null)[];
  technologies?(row: Row): readonly string[];
  partial: boolean;
  view: View;
  onView(patch: Partial<View>): void;
  /** The technology filter was just set from another table. */
  arrived: boolean;
  onArrived(): void;
}

/** What the keyboard goes to comes into sight whole: a browser leaves a cell as it is that stands half past the edge of the table's box. */
const intoSight = ({ target }: FocusEvent<HTMLElement>) => {
  if (target.matches(":focus-visible")) (target.closest(".cell-field") ?? target).scrollIntoView({ block: "nearest", inline: "nearest" });
};

function Table<Row extends { id: string }>({ tab, rows, columns, filters, texts, technologies, partial, view, onView, arrived, onArrived }: TableProps<Row>) {
  const { query, sort, on, technology, all } = view;
  const tableRef = useRef<HTMLTableElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const [one, many] = ROW_WORD[tab];

  const chosen = filters.filters.filter((f) => on.includes(f.id));
  const keeps = (r: Row) => chosen.every((f) => f.ids.has(r.id)) && (technology === null || !!technologies?.(r).includes(technology)) && found(query, texts(r));
  const by = sort && columns.find((c) => c.id === sort.column);
  const sorted = () => (by ? sortedBy(rows, sort.descending, (r) => (by.number ? by.number(r) : by.text!(r)?.trim() || null)) : rows);

  // The order is worked out when the table is sorted, searched or filtered. A save moves no row and takes none away.
  const of = JSON.stringify([query, sort, on, technology]);
  const settled = useContext(SettledContext);
  const fresh = () => orderOf(of, sorted().filter(keeps), rows, !settled);
  const [order, setOrder] = useState(fresh);
  const now = order.of === of && !(order.early && settled) ? followed(order, rows) : fresh();
  if (now !== order) setOrder(now);
  const list = placed(now, rows, keeps);
  const shown = all ? list : list.slice(0, SHOWN);
  const count = list.length === rows.length ? plural(rows.length, one, many) : `${list.length} of ${plural(rows.length, one, many)}`;

  // A filter that finds nothing is left out. One that found something stays while the page is open, so that it can be seen to reach 0.
  const [offered, setOffered] = useState<ReadonlySet<FilterId>>(new Set());
  const more = filters.filters.filter((f) => !offered.has(f.id) && (f.ids.size > 0 || on.includes(f.id)));
  if (more.length) setOffered(new Set([...offered, ...more.map((f) => f.id)]));

  // "Show all" goes away when pressed: the focus moves to the first row it brought.
  const [allPressed, setAllPressed] = useState(false);
  useEffect(() => {
    if (!allPressed) return;
    setAllPressed(false);
    tableRef.current?.querySelectorAll<HTMLElement>("tbody th")[SHOWN]?.querySelector("button")?.focus();
  }, [allPressed]);
  useEffect(() => {
    if (!arrived) return;
    onArrived();
    chip.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the table opens
  }, []);

  if (rows.length === 0) {
    const empty = emptyTable(tab, partial);
    return (
      <EmptyPage title={empty.title} picture="table" testId="model-empty">
        {empty.next}
      </EmptyPage>
    );
  }
  return (
    <>
      <div className="metrics-bar">
        <label className="access-filter">
          Search <input ref={search} type="search" value={query} onChange={(e) => onView({ query: e.target.value })} data-testid="model-search" />
        </label>
        {(offered.size > 0 || technology !== null) && (
          <div className="dec-chips model-filters" role="group" aria-label={`Only the ${many} with`}>
            {technology !== null && (
              <button
                ref={chip}
                className="tiny on"
                aria-label={`Technology: ${technology}. Remove this filter`}
                title="Remove this filter"
                onClick={() => {
                  onView({ technology: null });
                  search.current?.focus();
                }}
                data-testid="model-technology"
              >
                Technology: {technology} <span aria-hidden="true">×</span>
              </button>
            )}
            {filters.filters
              .filter((f) => offered.has(f.id))
              .map((f) => (
                <button
                  key={f.id}
                  className={`tiny${on.includes(f.id) ? " on" : ""}`}
                  aria-pressed={on.includes(f.id)}
                  title={f.title}
                  onClick={() => onView({ on: on.includes(f.id) ? on.filter((x) => x !== f.id) : [...on, f.id] })}
                  data-testid={`model-filter-${f.id}`}
                >
                  {f.label} {f.ids.size}
                </button>
              ))}
          </div>
        )}
        <span className="muted small" data-testid="model-count">
          {count}
        </span>
        <SaidLater of={of} text={`${count}, ${sortSaid(by ? { label: by.label, descending: sort!.descending, isText: !by.number } : null)}`} testId="model-said" />
      </div>
      {filters.note && (
        <p className="muted small" data-testid="model-note">
          {filters.note}
        </p>
      )}
      {/* A box that can scroll sideways is reachable by keyboard. */}
      <div className="table-wrap" role="region" aria-label={`Table of the ${many}`} tabIndex={0}>
        <table ref={tableRef} className={`metrics-table model-table model-${tab}`} data-testid="model-table" aria-label={TAB_LABEL[tab]} onFocus={intoSight}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.id} scope="col" className={`col-${c.id}`} aria-sort={sort?.column === c.id ? (sort.descending ? "descending" : "ascending") : undefined}>
                  <button className="ghost metrics-sort" onClick={() => onView({ sort: nextSort(sort, c.id, () => !c.number) })} title="Sort by it" data-testid={`model-sort-${c.id}`}>
                    {c.label}
                    <span aria-hidden="true">{sort?.column === c.id ? (sort.descending ? " ▼" : " ▲") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ key, row }) => (
              <tr key={key} data-return={row.id} data-testid={`model-row-${row.id}`}>
                {columns.map((c, i) =>
                  i === 0 ? (
                    <th key={c.id} scope="row" className={`col-${c.id}`}>
                      {c.cell(row)}
                    </th>
                  ) : (
                    <td key={c.id} className={`col-${c.id}${c.number ? " num" : ""}`}>
                      {c.cell(row)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length === 0 && <EmptyNote>{query.trim() ? `Nothing matches “${query.trim()}”.` : `No ${one} is left.`}</EmptyNote>}
      {list.length > shown.length && (
        <button
          onClick={() => {
            onView({ all: true });
            setAllPressed(true);
          }}
          data-testid="model-all"
        >
          Show all {list.length}
        </button>
      )}
    </>
  );
}

// ------------------------------------------------------------------ the columns

const textOr = (value: string) => (value.trim() ? value : <Nothing />);
const technologiesOr = (names: readonly string[]) => (names.length ? <Technologies names={names} /> : <Nothing />);

interface ElementCells extends Pick<Props, "onReveal" | "onDependencies" | "onRename" | "onElement"> {
  canEdit: boolean;
  /** The technologies to pick from. */
  known: string[];
}

function elementColumns({ canEdit, known, onReveal, onDependencies, onRename, onElement }: ElementCells): Column<ElementRow>[] {
  /** The name, description and technology of a copy from the shared catalog are changed there. */
  const own = (r: ElementRow) => canEdit && !r.element.catalogId;
  return [
    {
      id: "name",
      label: "Name",
      text: (r) => r.element.name,
      cell: (r) => {
        const { id, name } = r.element;
        const link = (now: string) => (
          <button className="link" onClick={() => onReveal(id)} title="Show on the diagram" data-testid={`model-open-${id}`}>
            {now}
          </button>
        );
        if (!own(r)) return link(name);
        return <TextCell what={`name of ${name}`} value={name} testId={`model-name-${id}`} beside={link} onSave={(v) => onRename(id, v)} />;
      },
    },
    { id: "kind", label: "Kind", text: (r) => KIND_LABEL[r.element.kind], cell: (r) => KIND_LABEL[r.element.kind] },
    { id: "inside", label: "Inside", text: (r) => r.inside, cell: (r) => r.inside },
    {
      id: "technology",
      label: "Technology",
      text: (r) => r.element.technology,
      cell: (r) => {
        const { id, name, kind, technologies } = r.element;
        if (!needsTechnology(kind)) return <Technologies names={technologies} />;
        if (!own(r)) return technologiesOr(technologies);
        return <TagsCell what={`technology of ${name}`} value={technologies} suggestions={known} testId={`model-technology-${id}`} onSave={(v) => onElement(id, { technology: v })} />;
      },
    },
    {
      id: "owner",
      label: "Owner",
      text: (r) => r.owner,
      cell: ({ element: { id, name, owner }, owner: shown, ownerFrom }) => {
        const inherited = ownerFrom !== null && (
          <>
            {shown} <span className="muted small">from {ownerFrom}</span>
          </>
        );
        if (!canEdit) return inherited || textOr(owner);
        return (
          <TextCell
            what={`owner of ${name}`}
            value={owner}
            placeholder={ownerFrom !== null ? shown : undefined}
            testId={`model-owner-${id}`}
            empty={inherited || undefined}
            onSave={(v) => onElement(id, { owner: v })}
          />
        );
      },
    },
    {
      id: "description",
      label: "Description",
      text: (r) => r.element.description,
      cell: (r) => {
        const { id, name, description } = r.element;
        if (!own(r)) return textOr(description);
        return <TextCell what={`description of ${name}`} value={description} multiline testId={`model-description-${id}`} onSave={(v) => onElement(id, { description: v })} />;
      },
    },
    {
      id: "lines",
      label: "Lines",
      number: (r) => r.lines,
      cell: ({ element: { id, name }, lines }) =>
        lines ? (
          <button
            className="link"
            onClick={() => onDependencies(id)}
            title="What uses it, and what it uses"
            aria-label={`${plural(lines, "line")} of ${name}: show its dependencies`}
            data-testid={`model-lines-${id}`}
          >
            {lines}
          </button>
        ) : (
          <span className="muted">0</span>
        ),
    },
    { id: "flows", label: "Flows", number: (r) => r.flows, cell: (r) => (r.flows ? r.flows : <span className="muted">0</span>) },
  ];
}

function lineColumns({ canEdit, known, onReveal, onLine }: Pick<Props, "onReveal" | "onLine"> & { canEdit: boolean; known: string[] }): Column<LineRow>[] {
  /** A line in words: two lines can have the same label. */
  const said = ({ line, from, to }: LineRow) => `the line ${line.description.trim() ? `"${line.description.trim()}" ` : ""}from ${from} to ${to}`;
  return [
    {
      id: "label",
      label: "Label",
      text: (r) => r.line.description,
      cell: (r) => {
        const { id, description } = r.line;
        const link = (now: string) => (
          <button className="link" onClick={() => onReveal(id)} title="Show on the diagram" data-testid={`model-open-${id}`}>
            {now.trim() || "No label"}
          </button>
        );
        if (!canEdit) return link(description);
        return <TextCell what={`label of ${said(r)}`} value={description} testId={`model-label-${id}`} beside={link} onSave={(v) => onLine(id, { description: v })} />;
      },
    },
    { id: "from", label: "From", text: (r) => r.from, cell: (r) => r.from },
    { id: "to", label: "To", text: (r) => r.to, cell: (r) => r.to },
    {
      id: "technology",
      label: "Technology",
      text: (r) => r.line.technology,
      cell: (r) => {
        const { id, technologies } = r.line;
        if (!canEdit) return technologiesOr(technologies);
        return <TagsCell what={`technology of ${said(r)}`} value={technologies} suggestions={known} testId={`model-technology-${id}`} onSave={(v) => onLine(id, { technology: v })} />;
      },
    },
    { id: "flows", label: "Flows", number: (r) => r.flows, cell: (r) => (r.flows ? r.flows : <span className="muted">0</span>) },
  ];
}

function technologyColumns(onPick: (tab: "elements" | "lines", technology: string) => void): Column<TechnologyRow>[] {
  /** A number leads to what it counts. */
  const cell = (tab: "elements" | "lines") => (r: TechnologyRow) =>
    r[tab] ? (
      <button className="link" onClick={() => onPick(tab, r.id)} aria-label={`${plural(r[tab], ...ROW_WORD[tab])} with ${r.id}: show them`} data-testid={`model-${tab}-with-${r.id}`}>
        {r[tab]}
      </button>
    ) : (
      <span className="muted">0</span>
    );
  return [
    {
      id: "name",
      label: "Name",
      text: (r) => r.id,
      cell: (r) => (
        // Some are only on lines (a protocol): their name leads to those.
        <button className="link" onClick={() => onPick(r.elements ? "elements" : "lines", r.id)} title={`Show the ${r.elements ? "elements" : "lines"} that have it`}>
          <TechName name={r.id} />
        </button>
      ),
    },
    { id: "elements", label: "Elements", number: (r) => r.elements, cell: cell("elements") },
    { id: "lines", label: "Lines", number: (r) => r.lines, cell: cell("lines") },
  ];
}

function flowColumns(onOpen: (key: string) => void): Column<FlowRow>[] {
  return [
    {
      id: "title",
      label: "Title",
      text: (r) => r.title,
      cell: (r) => (
        <button className="link" onClick={() => onOpen(r.id)} title="Open the flow">
          {r.title}
        </button>
      ),
    },
    { id: "steps", label: "Steps", number: (r) => r.steps, cell: (r) => r.steps },
    { id: "parts", label: "Parts passed", number: (r) => r.parts, cell: (r) => r.parts },
  ];
}
