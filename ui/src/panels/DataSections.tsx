/**
 * The shared catalog and data sections of the panels (HUB-06):
 * - CatalogSection: an element's link to a shared catalog element (link, update from the catalog, unlink);
 * - DataSection: the data an element holds (its own, plus the catalog's for a linked copy);
 * - DataAccessSection: which of that data a relationship reads or writes.
 */

import { useState } from "react";
import { api } from "../api";
import { isExport } from "../exportMode";
import { Section } from "./formParts";
import { encodePart } from "../common/encodePart";
import { Icon } from "../common/icons";
import { DATA_ACCESS_LETTERS, DATA_KINDS, type AppState, type CatalogEntry, type DataAccess, type DataAsset, type DataKind, type ElementSummary, type Relationship } from "../types";
import type { Common } from "./panelProps";
import { LEGACY_WRITE_TEXT, accessWords, assetsOf } from "../../../src/shared/dataAccess";

/** Fields of a linked copy that differ from its catalog element. */
function driftOf(el: ElementSummary, e: CatalogEntry): string[] {
  const out: string[] = [];
  if (el.name !== e.name) out.push("name");
  if (el.description !== e.description) out.push("description");
  if ((el.kind === "container" || el.kind === "component") && el.technologies.join(", ") !== e.technology) out.push("technology");
  return out;
}

export function CatalogSection({ element, catalog, mutate, readOnly }: { element: ElementSummary; catalog: CatalogEntry[]; mutate: Common["mutate"]; readOnly: boolean }) {
  const entry = element.catalogId ? catalog.find((c) => c.id === element.catalogId) : undefined;
  const candidates = catalog.filter((c) => c.kind === element.kind);
  if (!element.catalogId && !candidates.length) return null;
  const drift = entry ? driftOf(element, entry) : [];
  return (
    <Section title="Shared catalog" count={element.catalogId ? 1 : 0} testId="sec-catalog">
      {element.catalogId ? (
        <>
          <p className="panel-note" data-testid="catalog-linked">
            <Icon name="star" size={12} /> A copy of the shared catalog's <strong>{entry?.name ?? element.catalogId}</strong>
            {entry?.parentName ? ` (in ${entry.parentName})` : ""}. Its name and description (and technology, for a container or component) come from the catalog; notes, cost, owner and tags are this
            project's own.{" "}
            {entry && !isExport() && (
              <a href={`#/catalog?e=${encodePart(element.catalogId)}`} data-testid="catalog-open">
                Open in catalog
              </a>
            )}
          </p>
          {!entry && <p className="error-text small">That element is no longer in the catalog.</p>}
          {drift.length > 0 && (
            <p className="warn-note small" data-testid="catalog-drift-note">
              <Icon name="warning" size={12} /> Differs from the catalog: {drift.join(", ")}. {drift.includes("name") ? "Another element here has the catalog's name: rename it, then update." : ""}
            </p>
          )}
          {!readOnly && (
            <div className="row wrap">
              {entry && (
                <button className="small" onClick={() => void mutate(() => api.syncCatalog(element.id))} disabled={!drift.length} data-testid="catalog-sync">
                  Update from catalog
                </button>
              )}
              <button className="small ghost" onClick={() => void mutate(() => api.unlinkCatalog(element.id))} title="Make it this project's own element" data-testid="catalog-unlink">
                Unlink
              </button>
            </div>
          )}
        </>
      ) : (
        <label className="field">
          <span>This is the same as a shared element</span>
          <select value="" disabled={readOnly} onChange={(e) => e.target.value && void mutate(() => api.linkCatalog(element.id, e.target.value))} data-testid="catalog-link">
            <option value="">Link to a catalog element…</option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.parentName ? ` (in ${c.parentName})` : ""}
              </option>
            ))}
          </select>
          <span className="muted small">Its name, description and technology then come from the catalog, and its shared data shows here.</span>
        </label>
      )}
    </Section>
  );
}

const blank = (): DataAsset => ({ name: "", kind: "table" });

export function DataSection({ element, catalog, mutate }: { element: ElementSummary; catalog: CatalogEntry[] | null; mutate: Common["mutate"] }) {
  const { shared, own } = assetsOf(element, catalog);
  const [rows, setRows] = useState<DataAsset[]>(own);
  const [dirty, setDirty] = useState(false);
  const save = (next: DataAsset[]) => {
    setRows(next);
    setDirty(false);
    void mutate(() => api.updateElement(element.id, { data: next.filter((r) => r.name.trim()) }));
  };
  const set = (i: number, patch: Partial<DataAsset>) => {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  return (
    <Section title="Data" count={shared.length + own.length} testId="sec-data" part="dp.data">
      {shared.length > 0 && (
        <>
          <span className="muted small">Shared (from the catalog)</span>
          <ul className="data-list">
            {shared.map((a) => (
              <li key={a.name}>
                <strong>{a.name}</strong> <span className="muted small">{a.kind}</span>
                {a.owner && <span className="muted small"> · owner {a.owner}</span>}
                {a.sensitive && <span className="pill-badge err">sensitive</span>}
              </li>
            ))}
          </ul>
          <span className="muted small">{element.catalogId ? "This project's own" : "Own"}</span>
        </>
      )}
      {rows.map((r, i) => (
        <div key={i} className="data-row" data-part={i} data-testid={`data-row-${i}`}>
          <input
            value={r.name}
            placeholder="Name, e.g. customers"
            onChange={(e) => set(i, { name: e.target.value })}
            onBlur={() => dirty && save(rows)}
            aria-label="Data name"
            data-testid={`data-name-${i}`}
            data-part="name"
          />
          <select value={r.kind} onChange={(e) => save(rows.map((x, j) => (j === i ? { ...x, kind: e.target.value as DataKind } : x)))} aria-label="Kind">
            {DATA_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input value={r.owner ?? ""} placeholder="Owner" onChange={(e) => set(i, { owner: e.target.value })} onBlur={() => dirty && save(rows)} aria-label="Owner" data-part="owner" />
          <label className="data-sens" title="Holds sensitive or personal data">
            <input type="checkbox" checked={!!r.sensitive} onChange={(e) => save(rows.map((x, j) => (j === i ? { ...x, sensitive: e.target.checked || undefined } : x)))} /> sensitive
          </label>
          <button className="ghost icon edit-only" aria-label={`Remove ${r.name || "this row"}`} onClick={() => save(rows.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button className="add edit-only" onClick={() => setRows([...rows, blank()])} data-testid="data-add">
        + Add a table, topic or bucket
      </button>
    </Section>
  );
}

const LETTER_LABELS: [string, string][] = [
  ["C", "Creates"],
  ["R", "Reads"],
  ["U", "Updates"],
  ["D", "Deletes"],
];

export function DataAccessSection({
  rel,
  state,
  catalog,
  mutate,
  title = "Data access",
}: {
  rel: Relationship;
  state: AppState;
  catalog: CatalogEntry[] | null;
  mutate: Common["mutate"];
  title?: string;
}) {
  const el = (id: string) => state.elements.find((e) => e.id === id);
  // The data at the destination first (a service writing to a database), then at the source.
  const ends = [rel.destinationId, rel.sourceId].map((id) => {
    const a = assetsOf(el(id), catalog);
    return { id, name: el(id)?.name ?? id, assets: [...a.shared, ...a.own] };
  });
  const offered = ends.filter((e) => e.assets.length);
  const rowOf = (asset: string) => rel.dataAccess.find((x) => x.asset === asset);
  /** Its place in the stored list, for the way to it. */
  const placeOf = (asset: string) => {
    const i = rel.dataAccess.findIndex((x) => x.asset === asset);
    return i < 0 ? undefined : i;
  };
  const unknown = rel.dataAccess.filter((x) => !ends.some((e) => e.assets.some((a) => a.name === x.asset)));
  if (!offered.length && !rel.dataAccess.length) return null;
  /** The request row of a stored row that stays as it is: an untouched legacy row goes back as `{asset, mode: "write"}`, any other with its letters (never the view row itself). */
  const echo = (x: DataAccess): { asset: string; ops?: string; mode?: "write" } => (x.legacy ? { asset: x.asset, mode: "write" } : { asset: x.asset, ops: x.ops });
  /** Send the whole list with one asset's row set to `ops` (replaced in place; added at the end when new; "" removes it). */
  const setOps = (asset: string, ops: string) => {
    const has = rel.dataAccess.some((x) => x.asset === asset);
    const next = rel.dataAccess.map((x) => (x.asset === asset ? { asset, ops } : echo(x)));
    if (!has) next.push({ asset, ops });
    void mutate(() => api.updateRelationship(rel.id, { dataAccess: next as DataAccess[] }));
  };
  const toggle = (asset: string, letter: string) => {
    const row = rowOf(asset);
    const had = row?.ops ?? "";
    const ops = had.includes(letter) ? had.replace(letter, "") : had + letter;
    setOps(asset, [...DATA_ACCESS_LETTERS].filter((l) => ops.includes(l)).join(""));
  };
  return (
    <Section title={title} count={rel.dataAccess.length} testId="sec-data-access" part="dp.data.access">
      {offered.map((e) => (
        <div key={e.id}>
          <span className="muted small">Data of {e.name}</span>
          {e.assets.map((a) => (
            <div key={a.name} className="data-access-row" data-part={placeOf(a.name)}>
              <span>
                {a.name} <span className="muted small">{a.kind}</span>
              </span>
              <span className="access-letters" role="group" aria-label={`Access to ${a.name}`} data-testid={`access-${a.name}`}>
                {LETTER_LABELS.map(([l, word]) => {
                  const row = rowOf(a.name);
                  return (
                    <label key={l} className="access-letter">
                      <input
                        type="checkbox"
                        checked={!!row?.ops.includes(l)}
                        disabled={state.readOnly}
                        onChange={() => toggle(a.name, l)}
                        aria-label={`${word} ${a.name}`}
                        data-testid={`access-${a.name}-${l}`}
                      />
                      <span>{l}</span>
                    </label>
                  );
                })}
                {rowOf(a.name) && !rowOf(a.name)?.legacy && (
                  <span className="muted small" data-testid={`access-words-${a.name}`}>
                    {accessWords(rowOf(a.name)!.ops)}
                  </span>
                )}
                {rowOf(a.name)?.legacy && (
                  <span className="muted small access-legacy" data-testid={`access-legacy-${a.name}`}>
                    {LEGACY_WRITE_TEXT}{" "}
                    <button type="button" className="link edit-only" onClick={() => setOps(a.name, "CUD")} data-testid={`access-keep-${a.name}`}>
                      Keep C, U and D
                    </button>
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      ))}
      {unknown.map((x) => (
        <p key={x.asset} className="warn-note small" data-part={placeOf(x.asset)}>
          <Icon name="warning" size={12} /> {accessWords(x.ops, x.legacy)[0]!.toUpperCase() + accessWords(x.ops, x.legacy).slice(1)} "{x.asset}", which neither end lists.{" "}
          <button className="link edit-only" onClick={() => setOps(x.asset, "")}>
            Remove
          </button>
        </p>
      ))}
    </Section>
  );
}
