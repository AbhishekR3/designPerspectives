/** The Connections tab of the element panel: who uses it, then each neighbour once with the lines to and from it. */

import { useState } from "react";
import { EmptyNote } from "../common/Empty";
import { DIRECTION, linesSaid, neighboursSaid, type Direction, type Neighbour } from "../common/neighbours";
import { VisibleOnly } from "../common/Visibility";
import { USED_BY_MIN } from "../../../src/shared/usedBy";
import { KIND_LABEL, type AppState, type ElementSummary } from "../types";
import { AddConnection, ConnectionRow } from "./listEditors";
import type { Common } from "./panelProps";

interface Props {
  element: ElementSummary;
  neighbours: readonly Neighbour[];
  state: AppState;
  users: readonly string[];
  onReveal(id: string): void;
  /** Open the page with the same, a side for each direction, from where one goes on to the next element. */
  onOpenDependencies(): void;
  /** The shown version can be changed. */
  editable: boolean;
  showTechnology: boolean;
  mutate: Common["mutate"];
}

export function ElementConnections({ element, neighbours, users, onOpenDependencies, ...p }: Props) {
  const byId = new Map(p.state.elements.map((e) => [e.id, e]));
  return (
    <>
      {users.length >= USED_BY_MIN && (
        <div className="connections used-by" data-testid="used-by-list">
          <p className="small">
            Used by {users.length}:{" "}
            {users.map((u, i) => (
              <span key={u}>
                {i > 0 && ", "}
                <button className="link" onClick={() => p.onReveal(u)} data-testid={`used-by-user-${u}`}>
                  {byId.get(u)?.name ?? u}
                </button>
              </span>
            ))}
          </p>
        </div>
      )}
      <div className="connections neighbours">
        {neighbours.length === 0 ? (
          <EmptyNote testId="neighbours-empty">No incoming or outgoing lines.</EmptyNote>
        ) : (
          <p className="muted small">
            {neighboursSaid(neighbours.length)} <VisibleOnly on={!!p.state.partial} testId="neighbours-visible-only" />
            <button className="link neighbours-page" onClick={onOpenDependencies} data-testid="open-dependencies">
              Open as a page
            </button>
          </p>
        )}
        <ul>
          {neighbours.map((n) => (
            <NeighbourRow key={n.id} neighbour={n} other={byId.get(n.id)} {...p} />
          ))}
        </ul>
        {p.editable && (
          <div className="neighbour-add">
            <AddConnection direction="incoming" self={element} state={p.state} mutate={p.mutate} />
            <AddConnection direction="outgoing" self={element} state={p.state} mutate={p.mutate} />
          </div>
        )}
      </div>
    </>
  );
}

const way = (d: Direction) => (
  <span className="line-direction">
    <span aria-hidden="true">{DIRECTION[d].sign} </span>
    {DIRECTION[d].word}
  </span>
);

/** One neighbour. With one line, that line is shown and edited in the row itself; with more, a button opens them. */
function NeighbourRow({
  neighbour: n,
  other,
  state,
  onReveal,
  editable,
  showTechnology,
  mutate,
}: Pick<Props, "state" | "onReveal" | "editable" | "showTechnology" | "mutate"> & { neighbour: Neighbour; other: ElementSummary | undefined }) {
  const [open, setOpen] = useState(false);
  const viaName = (id: string | null) => (id === null ? null : (state.elements.find((e) => e.id === id)?.name ?? id));
  const name = (
    <button className="link" onClick={() => onReveal(n.id)} title="Show this element">
      {n.name}
    </button>
  );
  const meta = (
    <div className="neighbour-meta muted small">
      {other && <span>{KIND_LABEL[other.kind]}</span>}
      {way(n.direction)}
      {linesSaid(n) && <span>{linesSaid(n)}</span>}
    </div>
  );
  const row = { state, editable, showTechnology, mutate };
  const only = n.lines.length === 1 ? n.lines[0]! : null;
  if (only) return <ConnectionRow {...row} r={only.relationship} head={name} about={n.name} meta={meta} via={viaName(only.via)} testId={`neighbour-${n.id}`} />;
  return (
    <li data-testid={`neighbour-${n.id}`}>
      <div className="connection-head">{name}</div>
      {meta}
      <button className="link small" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${n.lines.length} lines with ${n.name}`}>
        {open ? "Hide" : "Show"} {n.lines.length} lines
      </button>
      {open && (
        <ul className="neighbour-lines">
          {n.lines.map((l) => (
            <ConnectionRow
              {...row}
              key={l.relationship.id}
              r={l.relationship}
              head={<span className="connection-way small">{way(l.direction)}</span>}
              about={`${n.name}: ${l.relationship.description}`}
              via={viaName(l.via)}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
