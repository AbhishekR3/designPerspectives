/**
 * The characteristics table (MOD-14, Wave 9): a page over the diagram with the needed and current stars of each part, the gap, why,
 * and the decisions about it. `p=characteristics` is the whole model, `p=characteristics/<element>` one system or container.
 */

import { Fragment, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  byGap,
  changeMark,
  changeWords,
  characteristicsCsv,
  characteristicsMarkdown,
  decisionsByFile,
  expectedText,
  GAP_FORMULA,
  gapText,
  HINT_NOTE,
  hintsFor,
  isQuality,
  isStars,
  movedText,
  noGapText,
  signed,
  type CharacteristicHint,
} from "../../../src/shared/characteristics";
import type { MetricFigureId } from "../../../src/shared/metricFigures";
import { SettledContext } from "../common/chosen";
import { CopyButton } from "../common/CopyButton";
import {
  inOrder,
  listKey,
  matches,
  modelRows,
  nextSort,
  partRows,
  rowsKey,
  sortRows,
  vitalityInput,
  type PageRow,
  type Sort,
  type SortColumn,
  type VitalitySources,
} from "../common/characteristicsText";
import type { MetricMark } from "../common/metricsText";
import { Icon } from "../common/icons";
import { plural } from "../common/plural";
import { isExport } from "../exportMode";
import { VitalitySection } from "./VitalitySection";
import { DrivingToggle, NOT_LISTED, RatingDetails } from "../common/RatingParts";
import { StarsField } from "../common/StarsField";
import { VisibleOnly } from "../common/Visibility";
import type { CharacteristicsApi } from "../hooks/useCharacteristics";
import { dialogOpen, TextField } from "../panels/formParts";
import { KIND_LABEL, type AppState, type CharacteristicDecision, type CharacteristicDef, type ElementSummary, type RatingPatch } from "../types";

/** Rows shown before "Show all". */
const SHOWN = 200;

interface Props {
  state: AppState;
  table: CharacteristicsApi;
  /** Another version is on its way: the pickers name it already, and the table would still be of the one before. */
  opening: boolean;
  /** The part the address names; null: the whole model. */
  partId: string | null;
  /** Save one row. Absent: this person cannot change ratings here. */
  onRate?(id: string, patch: RatingPatch): Promise<boolean>;
  /** Show the table of a part, or of the whole model. */
  onPart(id: string | null): void;
  onClose(): void;
  onReveal(id: string): void;
  onOpenDecision(id: string): void;
  /** Which version is shown and compared with. Absent in a static export, which holds one. */
  versions?: ReactNode;
  /** The coupling figures of the part shown, while they are known. */
  mark?: MetricMark;
  onMetric(figure: MetricFigureId): void;
  findings: VitalitySources["findings"];
  /** Ask BMO which stars it would give a part; absent for a person who may not run BMO. */
  onAskBmo?(element: string): void;
}

export function CharacteristicsPage({ state, table, opening, partId, onRate, onPart, onClose, onReveal, onOpenDecision, versions, mark, onMetric, findings, onAskBmo }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const elements = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const named = partId ? elements.get(partId) : undefined;
  const part = named && (named.kind === "softwareSystem" || named.kind === "container") ? named : null;
  /** The systems, each with its containers, in the order of the model. */
  const systems = useMemo(() => {
    const inside = new Map<string, ElementSummary[]>(state.elements.filter((e) => e.kind === "softwareSystem").map((s) => [s.id, []]));
    for (const e of state.elements) if (e.kind === "container") inside.get(e.parentId ?? "")?.push(e);
    return [...inside].map(([id, containers]) => ({ system: elements.get(id)!, containers }));
  }, [state.elements, elements]);

  // A part that is not measured, or a whole model, has no hints.
  const hintsOf = (name: string) => (mark ? hintsFor(name, mark.row, mark.cycle) : []);
  const measured = useMemo(
    () =>
      vitalityInput(
        {
          elements: state.elements,
          relationships: state.relationships,
          decisions: state.decisions,
          today: state.today,
          findings: { shown: findings.shown, data: findings.data, error: findings.error },
          snapshot: isExport(),
        },
        part?.id ?? null,
      ),
    [state.elements, state.relationships, state.decisions, state.today, findings.shown, findings.data, findings.error, part?.id],
  );

  // Escape closes the page, as on the Metrics page. A field with typed text keeps the key: there it takes the text back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.matches('[data-unsaved="true"]') || !(t === document.body || !!root.current?.contains(t) || !!t?.closest('[data-testid="dock-char"]'))) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // The link that led to another part goes with the table it stood in: the focus goes to the heading.
  const was = useRef(partId);
  useEffect(() => {
    if (was.current === partId) return;
    was.current = partId;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (heading.current) heading.current.tabIndex = -1;
    heading.current?.focus();
  }, [partId]);

  return (
    <div ref={root} className="page" data-testid="characteristics-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="characteristics-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1 ref={heading}>Characteristics</h1>
        <label className="char-pick">
          Part
          <select value={partId ?? ""} onChange={(e) => onPart(e.target.value || null)} data-testid="characteristics-part">
            <option value="">The whole model</option>
            {partId && !part && <option value={partId}>{named?.name ?? partId}</option>}
            {systems.map(({ system: s, containers }) => (
              <optgroup key={s.id} label={s.name}>
                <option value={s.id}>{s.name} (software system)</option>
                {containers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {part && onAskBmo && state.characteristics.length > 0 && (
          <button className="small" onClick={() => onAskBmo(part.id)} data-testid="characteristics-ask-bmo">
            Ask BMO for ratings
          </button>
        )}
        {versions ?? <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>}
        <VisibleOnly on={!!state.partial} />
      </header>
      <div className="notes-body-wrap char-wrap">
        {partId && !part ? (
          <p data-testid="characteristics-none">
            Only a software system or a container of this version has a table of its own.{" "}
            <button className="link" onClick={() => onPart(null)}>
              Show the whole model
            </button>
          </p>
        ) : (
          <>
            <Table
              key={partId ?? ""}
              state={state}
              table={table}
              opening={opening}
              part={part}
              elements={elements}
              onRate={onRate}
              onPart={onPart}
              onReveal={onReveal}
              onOpenDecision={onOpenDecision}
              hintsOf={hintsOf}
              onMetric={onMetric}
              asksBmo={!!onAskBmo}
            />
            <VitalitySection key={`vitality-${partId ?? ""}`} of={part ? `${part.name} and what is inside it` : "the whole model"} input={measured} />
          </>
        )}
      </div>
    </div>
  );
}

interface TableProps {
  state: AppState;
  table: CharacteristicsApi;
  opening: boolean;
  part: ElementSummary | null;
  elements: ReadonlyMap<string, ElementSummary>;
  onRate: Props["onRate"];
  onPart: Props["onPart"];
  onReveal: Props["onReveal"];
  onOpenDecision: Props["onOpenDecision"];
  hintsOf(name: string): CharacteristicHint[];
  onMetric: Props["onMetric"];
  /** This person could ask BMO, so an empty list says why it cannot be asked. */
  asksBmo: boolean;
}

const COLUMNS: { id: SortColumn; label: string }[] = [
  { id: "part", label: "Part" },
  { id: "name", label: "Characteristic" },
  { id: "target", label: "Needed" },
  { id: "rating", label: "Current" },
  { id: "gap", label: "Gap" },
];

function Table({ state, table, opening, part, elements, onRate, onPart, onReveal, onOpenDecision, hintsOf, onMetric, asksBmo }: TableProps) {
  const { data, fresh, error, reload } = table;
  const [sort, setSort] = useState<Sort>(null);
  const [query, setQuery] = useState("");
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<{ of: string; list: string; keys: string[] } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const after = useRef<HTMLParagraphElement>(null);
  // "Show all" goes away when pressed: the focus moves to the first row it brought.
  useEffect(() => {
    if (all) tableRef.current?.querySelectorAll<HTMLElement>("tbody [data-row]")[SHOWN]?.querySelector<HTMLElement>("button")?.focus();
  }, [all]);

  const rows = useMemo(() => (!data ? [] : part ? partRows(data, part, state.characteristics) : modelRows(data, elements)), [data, part, state.characteristics, elements]);
  const keep = (r: PageRow) => !!part || matches(r, query, onlyGaps);
  const of = rowsKey({ model: state.model.ref, compare: state.compare?.against ?? null }, state.characteristics);
  const list = listKey(of, sort, query, onlyGaps);
  if (data && (fresh || order?.of === of) && order?.list !== list) setOrder({ of, list, keys: (part ? rows : sortRows(byGap(rows), sort).filter(keep)).map((r) => r.key) });
  const arranged = order ? inOrder(order.keys, rows, elements, keep) : [];
  const defs = new Map(state.characteristics.map((d) => [d.name, d]));
  // While the table is read again its rows can have the names of the list before.
  const [listed, setListed] = useState(state.characteristics);
  if (fresh && listed !== state.characteristics) setListed(state.characteristics);
  const wasListed = fresh ? null : new Set(listed.map((d) => d.name));
  const quality = (r: PageRow) => isQuality(defs.get(r.name));
  const found = part ? [...arranged.filter((r) => !quality(r)), ...arranged.filter(quality)] : arranged;
  const shown = all ? found : found.slice(0, SHOWN);
  const decisions = useMemo(() => decisionsByFile(data?.decisions ?? []), [data]);
  const moved = useMemo(() => {
    const of = data?.before ? rows.map((r) => ({ ...r, part: r.part.id })) : [];
    return { text: movedText(of), spoken: movedText(of, true) };
  }, [data, rows]);
  // The table is asked for once the model is reloaded, so a choice shows until both are there.
  const settled = useContext(SettledContext) && fresh;

  // No star can be clicked meanwhile: it would go to the version that is left.
  if (opening)
    return (
      <p className="muted" role="status" data-testid="characteristics-opening">
        Opening the other version…
      </p>
    );
  const failed = error && (
    <p className="error" role="alert">
      Could not load the table: {error}{" "}
      <button className="small" onClick={reload}>
        Try again
      </button>
    </p>
  );
  if (!data || !order)
    return (
      failed || (
        <p className="muted" role="status">
          Computing…
        </p>
      )
    );
  if (data.problem && !data.parts.length)
    return (
      <p className="error" role="alert" data-testid="characteristics-problem">
        {data.problem}
      </p>
    );
  if (!part && !state.elements.some((e) => e.kind === "softwareSystem")) return <Empty title="No part to rate yet">Add a software system to the model. Its stars go in this table.</Empty>;
  if (!state.characteristics.length && !rows.length)
    return (
      <Empty title="No characteristic in the list">
        {`Add them with Characteristics in the sidebar, or with the gear of the Characteristics tab at the bottom left of the diagram.${asksBmo ? " BMO can be asked for ratings once the list has one." : ""}`}
      </Empty>
    );
  if (!part && !rows.length && !found.length) return <Empty title="Nothing is rated yet">Pick a software system or a container above, and give it stars.</Empty>;

  const compared = data.before;
  const title = `Characteristics of ${part ? part.name : "the whole model"}`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([characteristicsCsv(found, data.decisions, { compared: !!compared, bom: true })], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `characteristics-${part ? part.id : "model"}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const toggle = (key: string) => setOpen((o) => new Set(o.has(key) ? [...o].filter((k) => k !== key) : [...o, key]));
  const columns = part ? COLUMNS.slice(1) : COLUMNS;
  const span = columns.length + 2;

  return (
    <SettledContext.Provider value={settled}>
      {failed}
      {part && asksBmo && !state.characteristics.length && (
        <p className="muted" data-testid="characteristics-no-list">
          The project's list of characteristics is empty, so BMO cannot be asked for ratings.
        </p>
      )}
      {data.problem && (
        <p className="error" role="alert" data-testid="characteristics-problem">
          {data.problem}
        </p>
      )}
      {compared && (
        <p data-testid="characteristics-compared">
          Compared with {compared.title}:{" "}
          {moved.text ? (
            <span role="img" aria-label={moved.spoken}>
              {moved.text}
            </span>
          ) : (
            "no current stars moved."
          )}
        </p>
      )}
      {!part && compared && compared.gone.length > 0 && (
        <p className="muted">
          Rated in {compared.title} and not in this version: {compared.gone.map((g) => g.name).join(", ")}.
        </p>
      )}
      <div className="char-bar">
        {!part && (
          <>
            <label className="access-filter">
              Search <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="characteristics-search" />
            </label>
            <label className="char-check">
              <input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} data-testid="characteristics-only-gaps" />
              Only gaps
            </label>
            <span className="muted small" aria-live="polite" data-testid="characteristics-count">
              {query.trim() || onlyGaps ? `${found.length} of ${plural(rows.length, "row")}` : plural(found.length, "row")}
              {sort ? "" : ", biggest gap first"}
            </span>
          </>
        )}
        <span className="char-files">
          <button className="small" onClick={download} disabled={!found.length} title="Save the rows as they show, as a CSV file" data-testid="characteristics-csv">
            Download CSV
          </button>
          <CopyButton
            className="small"
            label="Copy as Markdown"
            testId="characteristics-markdown"
            disabled={!found.length}
            text={() => characteristicsMarkdown(found, data.decisions, { title, compared: compared?.title })}
          />
        </span>
      </div>
      {!part && shown.length > 0 && (
        <button className="small char-skip" onClick={() => after.current?.focus()} data-testid="characteristics-skip">
          Skip the table
        </button>
      )}
      {/* A box that can scroll sideways is reachable by keyboard. */}
      <div className="table-wrap" role="region" aria-label="Table of characteristics" tabIndex={0}>
        <table ref={tableRef} className="metrics-table char-table" data-testid="characteristics-table" aria-label={title}>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.id} scope="col" aria-sort={!part && sort?.column === c.id ? (sort.descending ? "descending" : "ascending") : undefined}>
                  {part ? (
                    c.label
                  ) : (
                    <button className="ghost metrics-sort" onClick={() => setSort(nextSort(sort, c.id))} title="Sort by it" data-testid={`characteristics-sort-${c.id}`}>
                      {c.label}
                      <span aria-hidden="true">{sort?.column === c.id ? (sort.descending ? " ▼" : " ▲") : ""}</span>
                    </button>
                  )}
                </th>
              ))}
              <th scope="col">Why</th>
              <th scope="col">Decisions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <Fragment key={r.key}>
                {part && quality(r) && (i === 0 || !quality(shown[i - 1]!)) && (
                  <tr className="char-group">
                    <th scope="colgroup" colSpan={span}>
                      Qualities
                    </th>
                  </tr>
                )}
                <Row
                  row={r}
                  whole={!part}
                  def={defs.get(r.name)}
                  listed={defs.has(r.name) || !!wasListed?.has(r.name)}
                  decisions={decisions}
                  comparing={!!compared}
                  open={open.has(r.key)}
                  onToggle={() => toggle(r.key)}
                  onRate={onRate}
                  onPart={onPart}
                  onReveal={onReveal}
                  onOpenDecision={onOpenDecision}
                  hints={hintsOf(r.name)}
                  onMetric={onMetric}
                />
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {found.length === 0 && <p className="muted">No row matches.</p>}
      {found.length > shown.length && (
        <button onClick={() => setAll(true)} data-testid="characteristics-all">
          Show all {found.length}
        </button>
      )}
      <p className="muted small" ref={after} tabIndex={-1}>
        {GAP_FORMULA}
      </p>
      {shown.some((r) => hintsOf(r.name).length > 0) && <p className="muted small">{HINT_NOTE}</p>}
    </SettledContext.Provider>
  );
}

function Empty({ title, children }: { title: string; children: string }) {
  return (
    <div className="empty-start" data-testid="characteristics-empty">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

interface RowProps {
  row: PageRow;
  whole: boolean;
  def: CharacteristicDef | undefined;
  /** Its name is in the project's list. Else nothing of the row can be set, only cleared. */
  listed: boolean;
  decisions: ReadonlyMap<string, CharacteristicDecision>;
  comparing: boolean;
  open: boolean;
  onToggle(): void;
  onRate: Props["onRate"];
  onPart: Props["onPart"];
  onReveal: Props["onReveal"];
  onOpenDecision: Props["onOpenDecision"];
  hints: CharacteristicHint[];
  onMetric: Props["onMetric"];
}

function Row({ row, whole, def, listed, decisions, comparing, open, onToggle, onRate, onPart, onReveal, onOpenDecision, hints, onMetric }: RowProps) {
  const { name, part } = row;
  const ids = whole ? `${part.id}-${name}` : name;
  const said = (what: string) => `${whole ? `${part.name}: ` : ""}${name}, ${what}`;
  const send = onRate && ((patch: Omit<RatingPatch, "name">) => onRate(part.id, { name, ...patch }));
  const save = listed ? send : undefined;
  const inherited = row.targetFrom !== undefined;
  const own = row.rating !== undefined || (!inherited && row.target !== undefined) || !!row.driving || !!row.note;
  const stored = isStars(row.rating) || (!inherited && isStars(row.target));
  const details = useId();
  const mark = comparing ? changeMark(row) : "";
  /** The stars of the other version, where they were others. */
  const before = (key: "rating" | "target") => comparing && row.was !== undefined && row.was?.[key] !== row[key] && <span className="muted small char-was">was {row.was?.[key] ?? "none"}</span>;
  return (
    <>
      <tr data-row data-testid={`char-row-${ids}`}>
        {whole && (
          <th scope="row" className="char-part" abbr={part.name}>
            {row.kind === "softwareSystem" || row.kind === "container" ? (
              <button className="link" onClick={() => onPart(part.id)} title="Show the table of this part">
                {part.name}
              </button>
            ) : (
              <button className="link" onClick={() => onReveal(part.id)} title="Show on its diagram">
                {part.name}
              </button>
            )}
            <span className="muted small char-kind">{KIND_LABEL[row.kind]}</span>
          </th>
        )}
        {/* The short name is what a screen reader says for the cells of the row. */}
        <th scope="row" className="char-cell" abbr={name}>
          <span className="char-title">{name}</span>
          {mark && (
            <span className="char-mark" title={changeWords(row)}>
              <span aria-hidden="true">{mark}</span>
              <span className="visually-hidden">{changeWords(row)}</span>
            </span>
          )}
          <span className="char-tools">
            <DrivingToggle name={whole ? `${part.name}, ${name}` : name} driving={!!row.driving} onSave={save && ((driving) => save({ driving: driving || null }))} />
            <button
              className="tiny"
              aria-expanded={open}
              aria-controls={open ? details : undefined}
              aria-label={`Details: ${whole ? `${part.name}, ` : ""}${name}`}
              onClick={onToggle}
              data-testid={`char-more-${ids}`}
            >
              Details
            </button>
          </span>
          {!listed && (
            <span className="char-hints">
              <span className="muted small">{NOT_LISTED}</span>
              {send && own && (
                <button
                  className="tiny"
                  aria-label={`Clear: ${whole ? `${part.name}, ` : ""}${name}`}
                  title="Takes the stars, Driving and the reason of this row away"
                  onClick={(e) => {
                    // The button goes once there is nothing left to clear: the focus stays at the table.
                    e.currentTarget.closest<HTMLElement>('[role="region"]')?.focus({ preventScroll: true });
                    void send({ rating: null, target: null, driving: null, note: null });
                  }}
                  data-testid={`char-clear-${ids}`}
                >
                  Clear
                </button>
              )}
            </span>
          )}
          {hints.length > 0 && (
            <span className="char-hints">
              {hints.map((h) => (
                <button
                  key={h.figure}
                  className="char-hint"
                  onClick={() => onMetric(h.figure)}
                  title={HINT_NOTE}
                  aria-label={`Hint: ${h.text}, for ${name}. Open the Metrics page`}
                  data-testid={`char-hint-${ids}-${h.figure}`}
                >
                  Hint: {h.text}
                </button>
              ))}
            </span>
          )}
        </th>
        <td>
          <StarsField
            kind="needed"
            label={said("needed stars")}
            ids={ids}
            value={inherited ? undefined : row.target}
            inherited={inherited ? row.target : undefined}
            onSave={save && ((target) => save({ target }))}
          />
          {before("target")}
        </td>
        <td>
          <StarsField kind="current" label={said("current stars")} ids={ids} value={row.rating} onSave={save && ((rating) => save({ rating }))} />
          {before("rating")}
        </td>
        <td className="char-gap">{row.gap !== null ? gapText(row.gap) : <span className="muted">{noGapText(row.rating, row.target)}</span>}</td>
        <td className="char-why">
          {save ? <TextField label={said("why")} hideLabel value={row.note ?? ""} placeholder="Why? (optional)" onCommit={(note) => save({ note: note.trim() ? note : null })} /> : row.note}
        </td>
        <td>
          {row.decisions.length > 0 && (
            <ul className="char-decisions">
              {row.decisions.map((d) => {
                const of = decisions.get(d.file);
                return (
                  <li key={d.file}>
                    <button className="link" onClick={() => onOpenDecision(d.id)} title={of?.title}>
                      {of?.expected ? `expected by ${d.id}: ${signed(d.change)}` : expectedText(d)}
                    </button>
                    {of && <span className="muted small"> {of.status}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </td>
      </tr>
      {open && (
        <tr className="char-details-row">
          <td colSpan={whole ? 7 : 6}>
            <RatingDetails id={details} testId={`char-details-${ids}`} stored={stored} row={row} def={def} />
          </td>
        </tr>
      )}
    </>
  );
}
