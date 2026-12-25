/**
 * The characteristics table (MOD-14, Wave 9): a page over the diagram with the needed and current stars of each part, the gap, why,
 * and the decisions about it. `p=characteristics` is the whole model, `p=characteristics/<element>` one system or container.
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
  isQuality,
  isStars,
  movedText,
  noGapText,
  signed,
} from "../../../src/shared/characteristics";
import { CopyButton } from "../common/CopyButton";
import { inOrder, matches, modelRows, nextSort, partRows, sortRows, type PageRow, type Sort, type SortColumn } from "../common/characteristicsText";
import { Icon } from "../common/icons";
import { plural } from "../common/plural";
import { DrivingToggle, RatingDetails } from "../common/RatingParts";
import { StarsField } from "../common/StarsField";
import type { CharacteristicsApi } from "../hooks/useCharacteristics";
import { dialogOpen, TextField } from "../panels/formParts";
import { KIND_LABEL, type AppState, type CharacteristicDecision, type CharacteristicDef, type ElementSummary, type RatingPatch } from "../types";

/** Rows shown before "Show all". */
const SHOWN = 200;

interface Props {
  state: AppState;
  table: CharacteristicsApi;
  /** The part the address names; null: the whole model. */
  partId: string | null;
  /** Save one row. Absent: this person cannot change ratings here. */
  onRate?(id: string, patch: RatingPatch): Promise<boolean>;
  /** Show the table of a part, or of the whole model. */
  onPart(id: string | null): void;
  onClose(): void;
  onReveal(id: string): void;
  onOpenDecision(id: string): void;
}

export function CharacteristicsPage({ state, table, partId, onRate, onPart, onClose, onReveal, onOpenDecision }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const elements = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const named = partId ? elements.get(partId) : undefined;
  const part = named && (named.kind === "softwareSystem" || named.kind === "container") ? named : null;
  const systems = state.elements.filter((e) => e.kind === "softwareSystem");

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
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        {/* The pickers that choose the versions to compare go here. */}
        <label className="char-pick">
          Part
          <select value={partId ?? ""} onChange={(e) => onPart(e.target.value || null)} data-testid="characteristics-part">
            <option value="">The whole model</option>
            {partId && !part && <option value={partId}>{named?.name ?? partId}</option>}
            {systems.map((s) => (
              <optgroup key={s.id} label={s.name}>
                <option value={s.id}>{s.name} (software system)</option>
                {state.elements
                  .filter((e) => e.kind === "container" && e.parentId === s.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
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
          <Table key={partId ?? ""} state={state} table={table} part={part} elements={elements} onRate={onRate} onPart={onPart} onReveal={onReveal} onOpenDecision={onOpenDecision} />
        )}
      </div>
    </div>
  );
}

interface TableProps {
  state: AppState;
  table: CharacteristicsApi;
  part: ElementSummary | null;
  elements: ReadonlyMap<string, ElementSummary>;
  onRate: Props["onRate"];
  onPart: Props["onPart"];
  onReveal: Props["onReveal"];
  onOpenDecision: Props["onOpenDecision"];
}

const COLUMNS: { id: SortColumn; label: string }[] = [
  { id: "part", label: "Part" },
  { id: "name", label: "Characteristic" },
  { id: "target", label: "Needed" },
  { id: "rating", label: "Current" },
  { id: "gap", label: "Gap" },
];

function Table({ state, table, part, elements, onRate, onPart, onReveal, onOpenDecision }: TableProps) {
  const { data, fresh, error, reload } = table;
  const [sort, setSort] = useState<Sort>(null);
  const [query, setQuery] = useState("");
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<{ list: string; keys: string[] } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  // "Show all" goes away when pressed: the focus moves to the first row it brought.
  useEffect(() => {
    if (all) tableRef.current?.querySelectorAll<HTMLElement>("tbody [data-row]")[SHOWN]?.querySelector<HTMLElement>("button")?.focus();
  }, [all]);

  const rows = useMemo(() => (!data ? [] : part ? partRows(data, part, state.characteristics) : modelRows(data, elements)), [data, part, state.characteristics, elements]);
  const keep = (r: PageRow) => !!part || matches(r, query, onlyGaps);
  // The order and the filter are worked out when the list opens and when one of these changes, never when a save comes back.
  const list = `${state.model.ref}|${state.compare?.against ?? ""}|${sort?.column ?? ""}|${sort?.descending ?? ""}|${query}|${onlyGaps}`;
  if (data && fresh && order?.list !== list) setOrder({ list, keys: (part ? rows : sortRows(byGap(rows), sort).filter(keep)).map((r) => r.key) });
  const arranged = order ? inOrder(order.keys, rows, elements, keep) : [];
  const defs = new Map(state.characteristics.map((d) => [d.name, d]));
  const quality = (r: PageRow) => isQuality(defs.get(r.name));
  const found = part ? [...arranged.filter((r) => !quality(r)), ...arranged.filter(quality)] : arranged;
  const shown = all ? found : found.slice(0, SHOWN);
  const decisions = useMemo(() => decisionsByFile(data?.decisions ?? []), [data]);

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
    return <Empty title="No characteristic in the list">Add them with Characteristics in the sidebar, or with the gear of the Characteristics tab at the bottom left of the diagram.</Empty>;
  if (!part && !rows.length && !found.length) return <Empty title="Nothing is rated yet">Pick a software system or a container above, and give it stars.</Empty>;

  const compared = data.before;
  const moved = compared ? movedText((part ? rows : modelRows(data, elements)).map((r) => ({ ...r, part: r.part.id }))) : "";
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
    <>
      {failed}
      {data.problem && (
        <p className="error" role="alert" data-testid="characteristics-problem">
          {data.problem}
        </p>
      )}
      {compared && (
        <p data-testid="characteristics-compared">
          Compared with {compared.title}: {moved || "no current stars moved."}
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
            text={characteristicsMarkdown(found, data.decisions, { title, compared: compared?.title })}
          />
        </span>
      </div>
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
                  decisions={decisions}
                  comparing={!!compared}
                  open={open.has(r.key)}
                  onToggle={() => toggle(r.key)}
                  onRate={onRate}
                  onPart={onPart}
                  onReveal={onReveal}
                  onOpenDecision={onOpenDecision}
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
      <p className="muted small">{GAP_FORMULA}</p>
    </>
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
  decisions: ReadonlyMap<string, CharacteristicDecision>;
  comparing: boolean;
  open: boolean;
  onToggle(): void;
  onRate: Props["onRate"];
  onPart: Props["onPart"];
  onReveal: Props["onReveal"];
  onOpenDecision: Props["onOpenDecision"];
}

function Row({ row, whole, def, decisions, comparing, open, onToggle, onRate, onPart, onReveal, onOpenDecision }: RowProps) {
  const { name, part } = row;
  const ids = whole ? `${part.id}-${name}` : name;
  const said = (what: string) => `${whole ? `${part.name}: ` : ""}${name}, ${what}`;
  const save = onRate && ((patch: Omit<RatingPatch, "name">) => onRate(part.id, { name, ...patch }));
  const inherited = row.targetFrom !== undefined;
  const stored = isStars(row.rating) || (!inherited && isStars(row.target));
  const details = `char-details-${ids}`;
  const mark = comparing ? changeMark(row) : "";
  /** The stars of the other version, where they were others. */
  const before = (key: "rating" | "target") => comparing && row.was !== undefined && row.was?.[key] !== row[key] && <span className="muted small char-was">was {row.was?.[key] ?? "none"}</span>;
  return (
    <>
      <tr data-row data-testid={`char-row-${ids}`}>
        {whole && (
          <th scope="row">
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
        <td className="char-cell">
          <span className="char-title">{name}</span>
          {mark && (
            <span className="char-mark" title={changeWords(row)}>
              <span aria-hidden="true">{mark}</span>
              <span className="visually-hidden">{changeWords(row)}</span>
            </span>
          )}
          <span className="char-tools">
            <DrivingToggle name={name} driving={!!row.driving} onSave={save && ((driving) => void save({ driving: driving || null }))} />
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
        </td>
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
            <RatingDetails id={details} stored={stored} row={row} def={def} />
          </td>
        </tr>
      )}
    </>
  );
}
