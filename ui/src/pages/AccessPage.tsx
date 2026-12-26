/**
 * Data access (Wave 4): a page over the diagram with who has which letters (create, read, update, delete) on which data,
 * for each person and each container, as the model says it. A cell shows the row's own letters and, greyed, what the row
 * can reach by following lines (src/shared/dataAccess.ts). The matrix is computed here from /api/state (and the hub's
 * catalog when the app has it), so the page reads only: it works in a read-only server, in a draft and in a static export.
 *
 * The grid is an ARIA grid with one tab stop (a roving tabindex): arrows move, Home and End go to the ends of the row,
 * Ctrl+Home and Ctrl+End to the corners, Enter or a click opens the cell's detail, Escape closes it (then the page).
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../common/icons";
import { VisibleOnly } from "../common/Visibility";
import { isExport } from "../exportMode";
import {
  ACCESS_GROUP_TITLES,
  LEGACY_WRITE_TEXT,
  accessCell,
  accessCsv,
  accessHolders,
  accessLetters,
  accessMatrix,
  accessWords,
  filterAccessMatrix,
  type AccessCell,
  type AccessColumn,
  type AccessExample,
  type AccessMatrix,
  type AccessRow,
} from "../../../src/shared/dataAccess";
import { DATA_ACCESS_LETTERS, type AppState, type CatalogEntry } from "../types";
import { peopleLink } from "./PeoplePage";

type Tab = "person" | "container";
const TAB_TITLE: Record<Tab, string> = { person: "People", container: "Containers" };
const LETTER_WORD: Record<string, string> = { C: "Creates", R: "Reads", U: "Updates", D: "Deletes" };

interface Props {
  state: AppState;
  /** The hub's shared catalog entries; null outside a hub (and in a static export). */
  catalog: CatalogEntry[] | null;
  /** The hub project shown (for the link to People and permissions). */
  project?: string | null;
  onClose(): void;
  /** Show an element or relationship on its diagram (closes the page). */
  onReveal(id: string): void;
}

/** The letters of a cell as the grid shows them: own letters normal, reach-only letters greyed. */
function CellLetters({ cell }: { cell: AccessCell }) {
  const reachOnly = [...cell.reach].filter((l) => !cell.own.includes(l)).join("");
  return (
    <>
      {cell.own && <span className="access-own">{cell.own}</span>}
      {reachOnly && (
        <span className="access-reach" title={`Can reach: ${accessWords(reachOnly)}`}>
          {reachOnly}
          <span className="sr-only"> (can reach)</span>
        </span>
      )}
      {cell.legacy && (
        <span className="access-legacy-mark" title={LEGACY_WRITE_TEXT}>
          old write
          <span className="sr-only"> ({LEGACY_WRITE_TEXT})</span>
        </span>
      )}
    </>
  );
}

/** What the cell says to a screen reader, as one sentence. */
function cellLabel(row: AccessRow, col: AccessColumn, cell: AccessCell | undefined): string {
  const parts = [`${row.name}, ${col.asset} of ${col.holderName}`];
  if (!cell) return `${parts[0]}: no access`;
  if (cell.own) parts.push(`own: ${accessWords(cell.own)}`);
  const reachOnly = [...cell.reach].filter((l) => !cell.own.includes(l)).join("");
  if (reachOnly) parts.push(`can reach: ${accessWords(reachOnly)}`);
  if (cell.legacy) parts.push(LEGACY_WRITE_TEXT);
  return parts.join("; ");
}

interface Detail {
  rowId: string;
  columnKey: string;
}

function ExampleLine({ letter, own, ex, m, state, onReveal }: { letter: string; own: boolean; ex: AccessExample; m: AccessMatrix; state: AppState; onReveal(id: string): void }) {
  const name = (id: string) => m.names.get(id) ?? id;
  const lines = ex.path.map((id) => {
    const r = state.relationships.find((x) => x.id === id);
    return { id, text: r ? `${name(r.sourceId)} → ${name(r.destinationId)}` : id };
  });
  const last = lines[lines.length - 1];
  return (
    <li data-testid={`access-example-${own ? "own" : "reach"}-${letter}`}>
      <strong>{letter}</strong> {LETTER_WORD[letter]?.toLowerCase()}
      {ex.legacy ? `, letters not chosen` : ""}: {own ? "on its own line" : `through ${ex.through.map(name).join(" → ")}, the letters of ${name(ex.actingId)}`} ({lines.map((l) => l.text).join("; ")}){" "}
      {last && (
        <button className="link small" onClick={() => onReveal(last.id)} data-testid={`access-show-${letter}`}>
          Show on diagram
        </button>
      )}
    </li>
  );
}

export function AccessPage({ state, catalog, project = null, onClose, onReveal }: Props) {
  const [tab, setTab] = useState<Tab>("person");
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [holderId, setHolderId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [pos, setPos] = useState({ r: 0, c: 0 });
  const grid = useRef<HTMLTableElement>(null);
  const detailOpen = useRef(false);
  detailOpen.current = !!detail;
  const cellAt = useRef({ r: 0, c: 0 });

  const full = useMemo(() => accessMatrix(state.elements, state.relationships, catalog), [state.elements, state.relationships, catalog]);
  const shown = useMemo(() => filterAccessMatrix(full, { rowKind: tab, sensitiveOnly, holderId: holderId || null }), [full, tab, sensitiveOnly, holderId]);
  const holders = useMemo(() => accessHolders(filterAccessMatrix(full, { rowKind: tab })), [full, tab]);
  // A holder chosen on one tab that has no data on the other: show everything again rather than an empty grid.
  const holderGone = !!holderId && !holders.some((h) => h.id === holderId);
  useEffect(() => {
    if (holderGone) setHolderId("");
  }, [holderGone]);

  const nRows = shown.rows.length;
  const nCols = shown.columns.length;
  const at = { r: Math.min(pos.r, Math.max(nRows - 1, 0)), c: Math.min(pos.c, Math.max(nCols - 1, 0)) };
  cellAt.current = at;

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("[role=dialog]")) return;
      // The cell detail closes first and the focus goes back to its cell; a second Escape closes the page.
      if (detailOpen.current) {
        e.preventDefault();
        e.stopPropagation();
        setDetail(null);
        const { r, c } = cellAt.current;
        window.setTimeout(() => grid.current?.querySelector<HTMLElement>(`[data-pos="${r},${c}"]`)?.focus());
        return;
      }
      onClose();
    };
    // Capture phase: the diagram's own Escape (clear the selection) must not take the key before the page does.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const focusCell = (r: number, c: number) => {
    setPos({ r, c });
    grid.current?.querySelector<HTMLElement>(`[data-pos="${r},${c}"]`)?.focus();
  };
  const open = (r: number, c: number) => {
    const row = shown.rows[r];
    const col = shown.columns[c];
    if (!row || !col) return;
    setDetail(accessCell(shown, row.id, col.key) ? { rowId: row.id, columnKey: col.key } : null);
  };
  const onGridKey = (e: KeyboardEvent<HTMLTableElement>) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-pos]");
    if (!t || nRows === 0 || nCols === 0) return;
    const [r, c] = t.dataset.pos!.split(",").map(Number) as [number, number];
    let next: [number, number] | null = null;
    if (e.key === "ArrowRight") next = [r, Math.min(c + 1, nCols - 1)];
    else if (e.key === "ArrowLeft") next = [r, Math.max(c - 1, 0)];
    else if (e.key === "ArrowDown") next = [Math.min(r + 1, nRows - 1), c];
    else if (e.key === "ArrowUp") next = [Math.max(r - 1, 0), c];
    else if (e.key === "Home") next = e.ctrlKey || e.metaKey ? [0, 0] : [r, 0];
    else if (e.key === "End") next = e.ctrlKey || e.metaKey ? [nRows - 1, nCols - 1] : [r, nCols - 1];
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(r, c);
      return;
    } else if (e.key === "Escape" && detail) {
      e.preventDefault();
      setDetail(null);
      return;
    }
    if (next) {
      e.preventDefault();
      focusCell(next[0], next[1]);
    }
  };

  // Column headers: one heading per holder in the "listed" group, one per other group.
  const spans: { key: string; title: string; sub: string | null; count: number }[] = [];
  for (const col of shown.columns) {
    const key = col.group === "listed" ? `h:${col.holderId}` : col.group;
    const last = spans[spans.length - 1];
    if (last && last.key === key) last.count += 1;
    else
      spans.push({
        key,
        title: col.group === "listed" ? col.holderName : ACCESS_GROUP_TITLES[col.group],
        sub: col.group === "listed" ? [col.holderParentName, col.holderExternal ? "external" : null, col.holderLinked ? "shared" : null].filter(Boolean).join(" · ") || null : null,
        count: 1,
      });
  }

  const csv = () => {
    const url = URL.createObjectURL(new Blob([accessCsv(shown, { bom: true })], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `data-access-${tab === "person" ? "people" : "containers"}.csv`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const detailRow = detail ? shown.rows.find((r) => r.id === detail.rowId) : undefined;
  const detailCol = detail ? shown.columns.find((c) => c.key === detail.columnKey) : undefined;
  const detailCell = detail ? accessCell(shown, detail.rowId, detail.columnKey) : undefined;
  const exp = isExport();

  let dataRow = -1;
  let lastSystem: string | null | undefined;
  const body: React.ReactNode[] = [];
  for (const row of shown.rows) {
    if (tab === "container" && row.systemId !== lastSystem) {
      lastSystem = row.systemId;
      body.push(
        <tr key={`sys-${row.systemId}`} role="row" className="access-system">
          <th role="rowheader" colSpan={nCols + 1} scope="colgroup" data-testid={`access-system-${row.systemId}`}>
            {row.systemName}
            {row.external && <span className="muted small"> · external</span>}
          </th>
        </tr>,
      );
    }
    dataRow += 1;
    const r = dataRow;
    body.push(
      <tr key={row.id} role="row" data-testid={`access-row-${row.id}`}>
        <th role="rowheader" scope="row" className="access-rowhead">
          {row.name}
          {tab === "person" && row.external && <span className="muted small"> · external</span>}
        </th>
        {shown.columns.map((col, c) => {
          const cell = accessCell(shown, row.id, col.key);
          return (
            <td
              key={col.key}
              role="gridcell"
              data-pos={`${r},${c}`}
              tabIndex={at.r === r && at.c === c ? 0 : -1}
              className={`access-cell${cell ? " has" : ""}${detail && detail.rowId === row.id && detail.columnKey === col.key ? " open" : ""}`}
              aria-label={cellLabel(row, col, cell)}
              aria-haspopup={cell ? "dialog" : undefined}
              data-testid={`access-cell-${row.id}-${col.asset}-${col.holderId}`}
              onFocus={() => setPos({ r, c })}
              onClick={() => {
                setPos({ r, c });
                open(r, c);
              }}
            >
              {cell && <CellLetters cell={cell} />}
            </td>
          );
        })}
      </tr>,
    );
  }

  const lettersOrder = (l: string) => DATA_ACCESS_LETTERS.indexOf(l);

  return (
    <div className="page" data-testid="access-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="access-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>Data access</h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <VisibleOnly on={!!state.partial} />
        <span className="grow" />
        <button className="ghost" onClick={csv} disabled={shown.entries.length === 0} title="Save what the filters show as a CSV file" data-testid="access-csv">
          CSV
        </button>
      </header>
      <div className="notes-body-wrap access-wrap">
        <div className="access-bar">
          <div className="dec-chips" role="tablist" aria-label="Rows">
            {(["person", "container"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={`tiny${tab === t ? " on" : ""}`}
                onClick={() => {
                  setTab(t);
                  setPos({ r: 0, c: 0 });
                  setDetail(null);
                }}
                data-testid={`access-tab-${t}`}
              >
                {TAB_TITLE[t]} {full.rows.filter((r) => r.kind === t).length}
              </button>
            ))}
          </div>
          <label className="access-filter">
            <input type="checkbox" checked={sensitiveOnly} onChange={(e) => setSensitiveOnly(e.target.checked)} data-testid="access-sensitive" /> Sensitive data only
          </label>
          <label className="access-filter">
            Held by{" "}
            <select value={holderId} onChange={(e) => setHolderId(e.target.value)} data-testid="access-holder">
              <option value="">Everything</option>
              {holders.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                  {h.parentName ? ` (${h.parentName})` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details className="access-legend" open data-testid="access-legend">
          <summary>How to read this</summary>
          <p className="small">
            Rows are the people and containers of your model, not dp's own roles. C creates, R reads, U updates and D deletes the data of the column, as the lines of the model say. Letters in normal
            type are on the row's own lines. Greyed letters mean <strong>can reach</strong>: the row can get there by following lines, which says what the path allows, not what the role may do. A line
            to a whole software system counts only that system's own lines; draw lines to its containers to see further. A cell marked "old write" has letters from a write whose letters were never
            chosen.
          </p>
          {!exp && (
            <p className="small">
              {!state.partial && (
                <>
                  <a href={peopleLink("roles", project)} data-testid="access-link-people">
                    People and permissions
                  </a>{" "}
                  for dp's own roles ·{" "}
                </>
              )}
              <a href="#/catalog" data-testid="access-link-data">
                The Data page
              </a>{" "}
              for who reads and writes each item across projects
            </p>
          )}
        </details>
        {nCols === 0 || nRows === 0 ? (
          <div className="empty-start" data-testid="access-empty">
            <h2>{nRows === 0 ? `No ${TAB_TITLE[tab].toLowerCase()} in this model` : "No data access to show"}</h2>
            <p>
              {full.columns.length === 0
                ? "List the data of a database, topic or bucket in its panel, then tick C, R, U or D on the lines that use it."
                : "No data matches the filters. Clear a filter to see the rest."}
            </p>
          </div>
        ) : (
          <div className="table-wrap access-scroll">
            <table
              className="access-grid"
              role="grid"
              ref={grid}
              aria-label={`Data access of ${TAB_TITLE[tab].toLowerCase()}`}
              aria-rowcount={nRows + 2}
              aria-colcount={nCols + 1}
              onKeyDown={onGridKey}
              data-testid="access-grid"
            >
              <thead>
                <tr role="row">
                  <th role="columnheader" rowSpan={2} className="access-corner">
                    {tab === "person" ? "Person" : "Container"}
                  </th>
                  {spans.map((s) => (
                    <th key={s.key} role="columnheader" colSpan={s.count} scope="colgroup" className="access-group" data-testid={`access-group-${s.key}`}>
                      {s.title}
                      {s.sub && <div className="muted small">{s.sub}</div>}
                    </th>
                  ))}
                </tr>
                <tr role="row">
                  {shown.columns.map((col) => (
                    <th key={col.key} role="columnheader" scope="col" className="access-colhead" data-testid={`access-col-${col.holderId}-${col.asset}`}>
                      {col.asset}
                      {col.sensitive && <span className="pill-badge err">sensitive</span>}
                      {col.group !== "listed" && <div className="muted small">{col.holderName}</div>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>{body}</tbody>
            </table>
          </div>
        )}
        {detail && detailRow && detailCol && detailCell && (
          <section className="access-detail" aria-label="Cell detail" data-testid="access-detail">
            <div className="access-detail-head">
              <h2>
                {detailRow.name} · {detailCol.asset} <span className="muted">of {detailCol.holderName}</span>
              </h2>
              <button className="ghost small" onClick={() => setDetail(null)} data-testid="access-detail-close">
                Close
              </button>
            </div>
            <p className="muted small">
              Own: {detailCell.own ? accessLetters(detailCell.own) : "none"} · Can reach: {detailCell.reach ? accessLetters(detailCell.reach) : "none"}
              {detailCell.legacy ? ` · ${LEGACY_WRITE_TEXT}` : ""}
            </p>
            <ul>
              {[...detailCell.own]
                .sort((a, b) => lettersOrder(a) - lettersOrder(b))
                .map((l) => {
                  const ex = detailCell.ownExamples[l as "C"];
                  return ex ? <ExampleLine key={`o${l}`} letter={l} own ex={ex} m={shown} state={state} onReveal={onReveal} /> : null;
                })}
              {[...detailCell.reach]
                .filter((l) => !detailCell.own.includes(l))
                .sort((a, b) => lettersOrder(a) - lettersOrder(b))
                .map((l) => {
                  const ex = detailCell.reachExamples[l as "C"];
                  return ex ? <ExampleLine key={`r${l}`} letter={l} own={false} ex={ex} m={shown} state={state} onReveal={onReveal} /> : null;
                })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
