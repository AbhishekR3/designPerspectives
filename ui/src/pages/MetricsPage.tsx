/**
 * Metrics (Wave 7, COD-12): a page over the diagram with how the parts depend on each other. "Model" is computed from the
 * model's relationships, per level, with how each figure is calculated; "From the code scan" is from the imports the last
 * code scan found, and is not in a static export. The address names what is shown: `p=metrics`, `p=metrics/<figure>`
 * (opens at that figure's explanation) and `p=metrics/scan`.
 */

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { COUNTED_ON, coverageNote, FIGURES, instabilityText, isMetricFigure, METRIC_FIGURES, NOT_COMPUTED, OTHER_COUNTS, workedExample, type MetricFigureId } from "../../../src/shared/metricFigures";
import { Icon } from "../common/icons";
import { MetricMembers } from "../common/MetricMembers";
import {
  CUT_TEXT,
  cycleSizes,
  cycleText,
  languagesText,
  MEMBERS_SHOWN,
  nextSort,
  notReadText,
  searchRows,
  sizeText,
  sortRows,
  wasText,
  type Sort,
  type SortColumn,
  type TableRow,
} from "../common/metricsText";
import { plural } from "../common/plural";
import { VisibleOnly } from "../common/Visibility";
import { isExport } from "../exportMode";
import { useScanMetrics, type MetricsApi } from "../hooks/useMetrics";
import { dialogOpen } from "../panels/formParts";
import { CODE_COVERAGE, METRIC_LEVELS, type AppState, type MetricBefore, type MetricLevel, type MetricsResponse, type ScanContainerMetrics, type ScanCoupling } from "../types";

const LEVEL_WORD: Record<MetricLevel, string> = { system: "Systems", container: "Containers", component: "Components" };
const LEVEL_NAME: Record<MetricLevel, string> = { system: "systems", container: "containers", component: "components" };
/** A column's name said alone: "Ca" and "Ce" get their words. */
const spokenColumn = (id: "ca" | "ce") => `${FIGURES[id].short}, ${FIGURES[id].name.toLowerCase()}`;

/** The dash of a missing figure, with words for a screen reader. */
function Dash({ why }: { why: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">{why}</span>
    </>
  );
}
/** Rows shown before "Show all". */
const SHOWN = 200;
const COLUMNS: { id: SortColumn; label: string; title?: string }[] = [
  { id: "name", label: "Name" },
  { id: "ca", label: "Ca", title: FIGURES.ca.name },
  { id: "ce", label: "Ce", title: FIGURES.ce.name },
  { id: "instability", label: "Instability" },
  { id: "lines", label: "Lines", title: "Relationships of the model these figures come from" },
  { id: "cycle", label: "Cycle" },
];

interface Props {
  state: AppState;
  metrics: MetricsApi;
  /** The address of the page: "metrics", "metrics/<figure>" or "metrics/scan". */
  page: string;
  onPage(page: string): void;
  onClose(): void;
  /** Show an element on the diagram where it is measured (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  /** Absent: the findings are not shown here. */
  onOpenFindings?(): void;
  /** Absent: this person cannot import code. */
  onOpenImport?(): void;
  /** Absent: the characteristics table is not here. */
  onOpenCharacteristics?(): void;
}

export function MetricsPage({ state, metrics, page, onPage, onClose, onReveal, onOpenDiagram, onOpenFindings, onOpenImport, onOpenCharacteristics }: Props) {
  const sub = page.slice("metrics/".length);
  // The scan's figures are of the whole code folder: not for a person whose role leaves something out (the server refuses it).
  const scanShown = !isExport() && !state.partial;
  const tab = scanShown && sub === "scan" ? "scan" : "model";
  const figure = isMetricFigure(sub) ? sub : null;
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState<MetricLevel>("system");

  // Escape closes the page, as on the Findings page: only for the page's own focus, so that what lies over it keeps its key.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!(t === document.body || !!root.current?.contains(t) || !!t?.closest('[data-testid="metrics-btn"]'))) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const all = scanShown ? (["model", "scan"] as const) : (["model"] as const);
  const pick = (t: "model" | "scan") => onPage(t === "scan" ? "metrics/scan" : "metrics");
  const onTabKey = (e: KeyboardEvent) => {
    const at = (all as readonly string[]).indexOf(tab);
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = all[(to + all.length) % all.length]!;
    pick(next);
    tabs.current?.querySelector<HTMLElement>(`[data-testid="metrics-tab-${next}"]`)?.focus();
  };

  return (
    <div ref={root} className="page" data-testid="metrics-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="metrics-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>Metrics</h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <VisibleOnly on={!!state.partial} />
      </header>
      <div className="notes-body-wrap metrics-wrap">
        <div className="tabbar" role="tablist" aria-label="Metrics" ref={tabs} onKeyDown={onTabKey}>
          {all.map((t) => (
            <button
              key={t}
              id={`metrics-tab-${t}`}
              role="tab"
              aria-selected={tab === t}
              aria-controls="metrics-panel"
              tabIndex={tab === t ? 0 : -1}
              className={`ghost tab${tab === t ? " on" : ""}`}
              onClick={() => pick(t)}
              data-testid={`metrics-tab-${t}`}
            >
              {t === "model" ? "Model" : "From the code scan"}
            </button>
          ))}
        </div>
        {onOpenCharacteristics && (
          <p className="muted small">
            These figures are computed. The stars that people give each part are in the{" "}
            <button className="link" onClick={onOpenCharacteristics} data-testid="metrics-to-characteristics">
              characteristics table
            </button>
            .
          </p>
        )}
        <div id="metrics-panel" role="tabpanel" aria-labelledby={`metrics-tab-${tab}`}>
          {tab === "model" ? (
            <ModelTab state={state} metrics={metrics} level={level} setLevel={setLevel} figure={figure} onReveal={onReveal} onOpenDiagram={onOpenDiagram} />
          ) : (
            <ScanTab state={state} onOpenFindings={onOpenFindings} onOpenImport={onOpenImport} />
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the model

interface ModelProps {
  state: AppState;
  metrics: MetricsApi;
  level: MetricLevel;
  setLevel(l: MetricLevel): void;
  figure: MetricFigureId | null;
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
}

function ModelTab({ state, metrics, level, setLevel, figure, onReveal, onOpenDiagram }: ModelProps) {
  const { data, error, reload } = metrics;
  // The figure the address names: its explanation is scrolled to and focused, once the figures are there.
  const reached = useRef<string | null>(null);
  useEffect(() => {
    if (!figure) reached.current = null;
    if (!figure || !data || reached.current === figure) return;
    reached.current = figure;
    const el = document.getElementById(`metric-how-${figure}`);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  }, [figure, data]);
  const elements = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const nameOf = (id: string) => elements.get(id)?.name ?? id;

  if (!data)
    return error ? (
      <p className="error" role="alert">
        Could not load the figures: {error}{" "}
        <button className="small" onClick={reload}>
          Retry
        </button>
      </p>
    ) : (
      <p className="muted" role="status">
        Computing…
      </p>
    );

  const empty = METRIC_LEVELS.every((l) => data.levels[l].rows.length === 0);
  return (
    <>
      {data.problem && (
        <p className="error" role="alert" data-testid="metrics-problem">
          {data.problem}
        </p>
      )}
      {empty ? (
        !data.problem && (
          <div className="empty-start" data-testid="metrics-empty">
            <h2>Nothing to measure yet</h2>
            <p>Add software systems and the lines between them. The figures are computed from those.</p>
          </div>
        )
      ) : (
        <>
          <div className="dec-chips metrics-levels" role="group" aria-label="Level">
            {METRIC_LEVELS.map((l) => (
              <button key={l} className={`tiny${level === l ? " on" : ""}`} aria-pressed={level === l} onClick={() => setLevel(l)} data-testid={`metrics-level-${l}`}>
                {LEVEL_WORD[l]} {data.levels[l].rows.length}
              </button>
            ))}
          </div>
          {data.before && <p data-testid="metrics-compared">Compared with {data.before.title}: a figure that was another one shows the old one beside it.</p>}
          <p className="muted small metrics-note" data-testid="metrics-coverage">
            {coverageNote(data.levels[level].lines)} {COUNTED_ON[level]}
          </p>
          <MetricTable key={level} data={data} level={level} elements={elements} onReveal={onReveal} />
          <Cycles data={data} level={level} elements={elements} onReveal={onReveal} onOpenDiagram={onOpenDiagram} />
        </>
      )}
      <HowCalculated data={data} level={level} nameOf={nameOf} />
    </>
  );
}

type Elements = ReadonlyMap<string, AppState["elements"][number]>;

function MetricTable({ data, level, elements, onReveal }: { data: MetricsResponse; level: MetricLevel; elements: Elements; onReveal(id: string): void }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // "Show all" goes away when pressed: the focus moves to the first row it brought.
  const tableRef = useRef<HTMLTableElement>(null);
  useEffect(() => {
    if (all) tableRef.current?.querySelectorAll<HTMLElement>("tbody th button")[SHOWN]?.focus();
  }, [all]);
  const { rows, cycles } = data.levels[level];
  const table = useMemo(() => {
    const sizes = cycleSizes(data.levels[level]);
    return rows.map((row): TableRow => {
      const el = elements.get(row.id);
      const parent = level === "system" ? null : (elements.get(el?.parentId ?? "")?.name ?? null);
      return { row, name: el?.name ?? row.id, parent, cycle: row.cycle ? (sizes.get(row.cycle) ?? 0) : 0 };
    });
  }, [data, level, rows, elements]);
  const sorted = useMemo(() => sortRows(table, sort), [table, sort]);
  const found = useMemo(() => searchRows(sorted, query), [sorted, query]);
  const shown = all ? found : found.slice(0, SHOWN);
  const before = useMemo(() => new Map<string, MetricBefore | null>(data.before?.changed.map((c) => [c.id, c.was]) ?? []), [data.before]);
  const members = useMemo(() => new Map(cycles.map((c) => [c.id, c.members])), [cycles]);

  if (rows.length === 0) return <p className="muted">No {LEVEL_NAME[level]} in this model.</p>;
  return (
    <>
      <div className="metrics-bar">
        <label className="access-filter">
          Search <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="metrics-search" />
        </label>
        <span className="muted small" role="status" data-testid="metrics-count">
          {query.trim() ? `${found.length} of ${plural(rows.length, "row")}` : plural(rows.length, "row")}
          {sort ? "" : ", sorted by Ca + Ce, highest first"}
        </span>
      </div>
      {/* A box that can scroll sideways is reachable by keyboard. */}
      <div className="table-wrap" role="region" aria-label="Table of figures" tabIndex={0}>
        <table ref={tableRef} className="metrics-table" data-testid="metrics-table" aria-label={`Figures of the ${LEVEL_NAME[level]}`}>
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.id} scope="col" aria-sort={sort?.column === c.id ? (sort.descending ? "descending" : "ascending") : undefined}>
                  <button
                    className="ghost metrics-sort"
                    onClick={() => setSort(nextSort(sort, c.id))}
                    title={c.title ? `${c.title}. Sort by it` : "Sort by it"}
                    aria-label={c.id === "ca" || c.id === "ce" ? spokenColumn(c.id) : undefined}
                    data-testid={`metrics-sort-${c.id}`}
                  >
                    {c.label}
                    <span aria-hidden="true">{sort?.column === c.id ? (sort.descending ? " ▼" : " ▲") : ""}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ row, name, parent, cycle }) => {
              const was = before.get(row.id);
              const added = before.has(row.id) && was === null;
              const cell = (f: "ca" | "ce" | "instability") => wasText(f, row, cycle, was);
              const cycleWas = wasText("cycle", row, cycle, was);
              return (
                <tr key={row.id} data-testid={`metrics-row-${row.id}`}>
                  <th scope="row">
                    <button className="link" onClick={() => onReveal(row.id)} data-testid={`metrics-open-${row.id}`}>
                      {name}
                    </button>
                    {parent && <span className="muted small"> in {parent}</span>}
                    {added && <span className="pill-badge"> new</span>}
                  </th>
                  <td className="num">
                    {row.ca}
                    <span className="muted">{cell("ca")}</span>
                  </td>
                  <td className="num">
                    {row.ce}
                    <span className="muted">{cell("ce")}</span>
                  </td>
                  <td className="num">
                    {row.instability === null ? <Dash why="no lines" /> : instabilityText(row.instability)}
                    <span className="muted">{cell("instability")}</span>
                  </td>
                  <td className="num">{row.lines}</td>
                  <td>
                    {row.cycle ? (
                      <>
                        <button className="link" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)} data-testid={`metrics-cycle-${row.id}`}>
                          {cycleText(cycle)}
                        </button>
                        {/* Before the chips: it is the end of the cycle's sentence (", was in none"). */}
                        <span className="muted">{cycleWas}</span>
                        {open === row.id && <MetricMembers ids={members.get(row.cycle) ?? []} label="Members of the cycle" name={(id) => elements.get(id)?.name ?? id} onOpen={onReveal} />}
                      </>
                    ) : (
                      <>
                        <span className="muted">No</span>
                        <span className="muted">{cycleWas}</span>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {found.length === 0 && <p className="muted">No name matches.</p>}
      {found.length > shown.length && (
        <button onClick={() => setAll(true)} data-testid="metrics-all">
          Show all {found.length}
        </button>
      )}
    </>
  );
}

function Cycles({ data, level, elements, onReveal, onOpenDiagram }: { data: MetricsResponse; level: MetricLevel; elements: Elements; onReveal(id: string): void; onOpenDiagram(key: string): void }) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (all) listRef.current?.querySelectorAll<HTMLElement>(":scope > li > .metrics-cycle-head button")[50]?.focus();
  }, [all]);
  const { cycles } = data.levels[level];
  const shown = all ? cycles : cycles.slice(0, 50);
  const outsideWord = (id: string) => (elements.get(id)?.kind === "container" ? "another container" : "another system");
  return (
    <section className="metrics-section" aria-labelledby="metrics-cycles-head" data-testid="metrics-cycles">
      <h2 id="metrics-cycles-head">Cycles</h2>
      {cycles.length === 0 && <p className="muted">No cycle among the {LEVEL_NAME[level]}.</p>}
      <ul className="metrics-cycles" ref={listRef}>
        {shown.map((c) => (
          <li key={c.id} data-testid={`metrics-cycle-group-${c.id}`}>
            <div className="metrics-cycle-head">
              <strong>{cycleText(c.members.length)}</strong>
              <button
                className="small"
                onClick={() => onOpenDiagram(c.diagram)}
                aria-label={`Open its diagram: ${cycleText(c.members.length).toLowerCase()} with ${elements.get(c.members[0]!)?.name ?? c.members[0]}`}
                data-testid={`metrics-cycle-open-${c.id}`}
              >
                Open its diagram
              </button>
            </div>
            <MetricMembers
              ids={c.members}
              label="Members of the cycle"
              name={(id) => elements.get(id)?.name ?? id}
              note={(id) => (c.outside.includes(id) ? outsideWord(id) : null)}
              onOpen={onReveal}
            />
            {c.outside.length > 0 && (
              <p className="muted small">
                {c.outside
                  .slice(0, MEMBERS_SHOWN)
                  .map((id) => elements.get(id)?.name ?? id)
                  .join(", ")}
                {c.outside.length > MEMBERS_SHOWN ? ` and ${c.outside.length - MEMBERS_SHOWN} more` : ""} {c.outside.length === 1 ? "stands" : "stand"} for everything inside, so the loop may not close
                there.
              </p>
            )}
          </li>
        ))}
      </ul>
      {cycles.length > shown.length && <button onClick={() => setAll(true)}>Show all {cycles.length} cycles</button>}
    </section>
  );
}

/** A worked example of a figure on the level shown, else on another one. */
function exampleOf(figure: MetricFigureId, data: MetricsResponse, level: MetricLevel, nameOf: (id: string) => string): string | null {
  for (const l of [level, ...METRIC_LEVELS.filter((x) => x !== level)]) {
    const at = data.levels[l];
    const example = data.examples[l];
    const row = example ? (at.rows.find((r) => r.id === example.id) ?? null) : null;
    const text = workedExample(figure, { example, row, cycle: at.cycles[0] ?? null }, nameOf);
    if (text) return l === level ? text : `${text} (from the ${LEVEL_NAME[l]})`;
  }
  return null;
}

function HowCalculated({ data, level, nameOf }: { data: MetricsResponse; level: MetricLevel; nameOf(id: string): string }) {
  return (
    <>
      <section className="metrics-section" aria-labelledby="metrics-how-head" data-testid="metrics-how">
        <h2 id="metrics-how-head">How it is calculated</h2>
        {METRIC_FIGURES.every((f) => FIGURES[f].by !== "BMO") && <p className="muted small">BMO gives none of these figures.</p>}
        {METRIC_FIGURES.map((id) => {
          const f = FIGURES[id];
          return (
            <article key={id} id={`metric-how-${id}`} tabIndex={-1} className="metrics-figure" aria-labelledby={`metric-how-${id}-head`} data-testid={`metric-how-${id}`}>
              <h3 id={`metric-how-${id}-head`}>
                {f.name} <span className="muted">({f.term === f.name ? f.short : `${f.short}, ${f.term.toLowerCase()}`})</span>
                {f.by === "BMO" && <span className="pill-badge">BMO</span>}
              </h3>
              <p className="metrics-formula">{f.formula}</p>
              <p>{f.counts}</p>
              <p>{f.meaning}</p>
              <p className="muted small">This figure is {f.class}.</p>
              <p data-testid={`metric-example-${id}`}>
                <strong>Example:</strong> {exampleOf(id, data, level, nameOf) ?? "No example in this model."}
              </p>
            </article>
          );
        })}
        <p className="muted">{OTHER_COUNTS}</p>
      </section>
      <section className="metrics-section" aria-labelledby="metrics-not-head" data-testid="metrics-not-computed">
        <h2 id="metrics-not-head">What dp does not compute</h2>
        <dl className="metrics-not">
          {NOT_COMPUTED.map((n) => (
            <Fragment key={n.name}>
              <dt>{n.name}</dt>
              <dd>{n.why}</dd>
            </Fragment>
          ))}
        </dl>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ the code scan

/** The figures of a folder or a container root, as four cells. */
function ScanCells({ at, names }: { at: ScanCoupling; names(ids: string[]): string }) {
  const none = at.ca === null ? "Nothing could be counted: no imports were read here, or no file is in a listed folder" : undefined;
  return (
    <>
      <td className="num" title={none}>
        {at.ca ?? <Dash why="not counted" />}
      </td>
      <td className="num" title={none}>
        {at.ce ?? <Dash why="not counted" />}
      </td>
      <td className="num" title={none ?? (at.instability === null ? "No imports either way" : undefined)}>
        {at.instability === null ? <Dash why={none ? "not counted" : "no imports either way"} /> : instabilityText(at.instability)}
      </td>
      <td>
        {at.cycleSize ? (
          <>
            {cycleText(at.cycleSize)}
            <div className="muted small">
              {names(at.cycle)}
              {at.cycleSize > at.cycle.length ? ` and ${at.cycleSize - at.cycle.length} more` : ""}
            </div>
          </>
        ) : (
          <span className="muted">{at.ca === null ? <Dash why="not counted" /> : "No"}</span>
        )}
      </td>
    </>
  );
}

function ScanTab({ state, onOpenFindings, onOpenImport }: { state: AppState; onOpenFindings?(): void; onOpenImport?(): void }) {
  const { data, error, reload } = useScanMetrics(`${state.root}|${state.version}`);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (root: string) => setClosed((c) => new Set(c.has(root) ? [...c].filter((x) => x !== root) : [...c, root]));
  const paths = (ids: string[]) => ids.join(", ");

  if (!data)
    return error ? (
      <p className="error" role="alert">
        Could not load the scan's figures: {error}{" "}
        <button className="small" onClick={reload}>
          Retry
        </button>
      </p>
    ) : (
      <p className="muted" role="status">
        Loading…
      </p>
    );
  const notRead = notReadText(data.importsNotRead);
  const title = (c: ScanContainerMetrics) => (c.names.length ? c.names.join(", ") : c.root === "." ? "The code folder" : c.root);
  return (
    <div data-testid="metrics-scan">
      {data.problem && (
        <p className="error" role="alert" data-testid="metrics-scan-problem">
          {data.problem}
        </p>
      )}
      {!data.scan ? (
        !data.problem && (
          <div className="empty-start" data-testid="metrics-no-scan">
            <h2>No code scan yet</h2>
            <p>{state.codeOff ?? "Scan the code on the Import code page, and its imports give figures here."}</p>
            {state.codeOff && !isExport() ? null : onOpenImport ? (
              <button onClick={onOpenImport} data-testid="metrics-to-import">
                Import code
              </button>
            ) : (
              <p className="muted">Someone who may import code can scan it.</p>
            )}
          </div>
        )
      ) : (
        <>
          <p>
            <strong>Approximate: from the imports the code scan found.</strong> {CODE_COVERAGE}
          </p>
          <p className="muted small" data-testid="metrics-scan-date">
            The scan file on this computer is from {data.scan.date}.
          </p>
          {data.scan.stale && (
            <p className="metrics-stale" data-testid="metrics-stale">
              The scan is out of date: dp reads imports in another way now, or the intake changed. Scan again.{" "}
              {onOpenImport && (
                <button className="link" onClick={onOpenImport}>
                  Open the Import code page
                </button>
              )}
            </p>
          )}
          {data.scan.cut.map((c) => (
            <p key={c} className="metrics-stale" data-testid={`metrics-cut-${c}`}>
              {CUT_TEXT[c]}
            </p>
          ))}
          <p className="muted small metrics-note">
            Containers mostly talk over the network, which imports do not show. An import from a file in no listed folder is not counted. So a container's figures can be too low.
          </p>
          {notRead && (
            <p className="small" data-testid="metrics-not-read">
              Source files whose imports dp did not read: {notRead}.
            </p>
          )}
          {data.containers.some((c) => c.ca === null || c.folders.some((f) => f.ca === null)) && (
            <p className="muted small" data-testid="metrics-scan-none">
              "—" means that nothing could be counted: dp read no imports there, or, for a container, none of its files is in a listed folder.
            </p>
          )}
          {data.containers.length === 0 ? (
            <p className="muted">The scan found no container with source files.</p>
          ) : (
            <div className="table-wrap" role="region" aria-label="Table of the scan's figures" tabIndex={0}>
              <table className="metrics-table" data-testid="metrics-scan-table" aria-label="Figures from the code scan">
                <thead>
                  <tr>
                    <th scope="col">Container or folder</th>
                    <th scope="col">Files</th>
                    <th scope="col">Languages</th>
                    <th scope="col">Size</th>
                    <th scope="col" aria-label={spokenColumn("ca")} title={FIGURES.ca.name}>
                      Ca
                    </th>
                    <th scope="col" aria-label={spokenColumn("ce")} title={FIGURES.ce.name}>
                      Ce
                    </th>
                    <th scope="col">Instability</th>
                    <th scope="col">Cycle</th>
                  </tr>
                </thead>
                {data.containers.map((c) => {
                  const open = !closed.has(c.root);
                  const inside = c.folders.length > 0 || c.elsewhere.files > 0;
                  return (
                    <tbody key={c.root}>
                      <tr className="metrics-root" data-testid={`scan-root-${c.root}`}>
                        <th scope="row">
                          {inside ? (
                            <button className="ghost metrics-fold" aria-expanded={open} onClick={() => toggle(c.root)} data-testid={`scan-fold-${c.root}`}>
                              <span aria-hidden="true">{open ? "▾" : "▸"}</span> {title(c)}
                            </button>
                          ) : (
                            title(c)
                          )}
                          {c.names.length > 0 && <div className="muted small">{c.root === "." ? "the code folder" : c.root}</div>}
                        </th>
                        <td className="num">{c.files}</td>
                        <td>{languagesText(c.languages)}</td>
                        <td className="num metrics-size">{sizeText(c.bytes)}</td>
                        <ScanCells at={c} names={paths} />
                      </tr>
                      {open &&
                        c.folders.map((f) => (
                          <tr key={f.path} data-testid={`scan-folder-${f.path}`}>
                            <th scope="row" className="metrics-folder">
                              {f.path}
                            </th>
                            <td className="num">{f.files}</td>
                            <td>{languagesText(f.languages)}</td>
                            <td className="num metrics-size">{sizeText(f.bytes)}</td>
                            <ScanCells at={f} names={paths} />
                          </tr>
                        ))}
                      {open && c.elsewhere.files > 0 && (
                        <tr data-testid={`scan-elsewhere-${c.root}`}>
                          <th scope="row" className="metrics-folder muted">
                            Files in no listed folder
                          </th>
                          <td className="num">{c.elsewhere.files}</td>
                          <td />
                          <td className="num metrics-size">{sizeText(c.elsewhere.bytes)}</td>
                          <td colSpan={4} />
                        </tr>
                      )}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
          {data.outside.files > 0 && (
            <p className="small" data-testid="metrics-outside">
              {plural(data.outside.files, "source file")} (<span className="metrics-size">{sizeText(data.outside.bytes)}</span>) {data.outside.files === 1 ? "lies" : "lie"} in none of these
              containers, so no figure counts {data.outside.files === 1 ? "it" : "them"}.
            </p>
          )}
          {data.ambiguousImports > 0 && (
            <p className="small" data-testid="metrics-ambiguous">
              {data.ambiguousImports} {data.ambiguousImports === 1 ? "import matches" : "imports match"} several files, so no edge was counted for {data.ambiguousImports === 1 ? "it" : "them"}.
            </p>
          )}
          {data.withoutCode.length > 0 && (
            <p className="small" data-testid="metrics-without-code">
              The scan found no source files for: {data.withoutCode.join(", ")}
            </p>
          )}
          {onOpenFindings && (
            <p className="small">
              Source files that no component maps are listed on the Findings page.{" "}
              <button className="link" onClick={onOpenFindings} data-testid="metrics-to-findings">
                Open the Findings page
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
