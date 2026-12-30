/**
 * Dependencies (MOD-22): a page over the diagram with one element in the middle, what uses it on the left and what it uses on the right, one
 * step far. Pressing a neighbour puts that one in the middle, with an address of its own (`p=dependencies/<element>`), so Back walks back.
 * Made from the state alone (common/neighbours.ts, as the Connections tab of the element panel): nothing is asked for and nothing is stored.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { HIDDEN_LINKS } from "../../../src/shared/hidingWords";
import { EmptyNote, EmptyPage } from "../common/Empty";
import { Icon } from "../common/icons";
import { emptySide, neighboursOf, SIDE, sideLinesSaid, sidesOf, type Neighbour } from "../common/neighbours";
import { usePageEscape } from "../common/usePageEscape";
import { HiddenNote, VisibleOnly } from "../common/Visibility";
import { KIND_LABEL, type AppState, type ElementSummary } from "../types";

/** Neighbours of a side shown before "Show all". */
const SHOWN = 50;

interface Props {
  state: AppState;
  /** The element in the middle, as the address names it; null: the address names none. */
  elementId: string | null;
  /** Put another element in the middle. */
  onElement(id: string): void;
  onModel(): void;
  onClose(): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
}

export function DependenciesPage({ state, elementId, onElement, onModel, onClose, onReveal }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLHeadingElement>(null);
  usePageEscape(root, onClose, { button: '[data-page~="dependencies"]' });
  const elements = useMemo(() => new Map(state.elements.map((e) => [e.id, e])), [state.elements]);
  const element = elementId === null ? undefined : elements.get(elementId);
  const sides = useMemo(() => (element ? sidesOf(neighboursOf(state.elements, state.relationships, element.id)) : null), [state.elements, state.relationships, element]);

  // The button that was pressed went with its list: the focus goes to the element that is in the middle now.
  const was = useRef(elementId);
  useEffect(() => {
    if (was.current === elementId) return;
    was.current = elementId;
    middle.current?.focus();
  }, [elementId]);

  const parent = element?.parentId ? elements.get(element.parentId) : undefined;
  return (
    <div ref={root} className="page" data-testid="dependencies-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="dependencies-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>Dependencies</h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <VisibleOnly on={!!state.partial} />
      </header>
      <div className="notes-body-wrap">
        {element && sides ? (
          <div className="deps">
            {/* First for the keyboard and for a screen reader, also where the three stand below each other. */}
            <section className="deps-middle" aria-labelledby="deps-middle" data-testid="deps-middle">
              <h2 id="deps-middle" ref={middle} tabIndex={-1}>
                {element.name}
              </h2>
              <p className="muted small">
                {KIND_LABEL[element.kind]}
                {parent && (
                  <>
                    {" in "}
                    <button className="link" onClick={() => onElement(parent.id)} title="Put it in the middle" data-testid="deps-parent">
                      {parent.name}
                    </button>
                  </>
                )}
              </p>
              {element.description.trim() && <p className="deps-description">{element.description}</p>}
              {state.partial?.elements.includes(element.id) && <HiddenNote words={HIDDEN_LINKS} testId="deps-hidden" />}
              <button className="small" onClick={() => onReveal(element.id)} data-testid="deps-open">
                Open in the diagram
              </button>
            </section>
            {(["in", "out"] as const).map((side) => (
              <Side key={`${side} ${element.id}`} side={side} middle={element.name} neighbours={sides[side]} elements={elements} partial={!!state.partial} onElement={onElement} onReveal={onReveal} />
            ))}
          </div>
        ) : (
          <EmptyPage
            title={elementId === null ? "No element is chosen" : "This element is not in the version you are looking at"}
            picture="neighbours"
            testId="dependencies-empty"
            actions={
              <button onClick={onModel} data-testid="dependencies-to-model">
                Open Model
              </button>
            }
          >
            Choose one on the page Model: the number of its lines leads here.
          </EmptyPage>
        )}
      </div>
    </div>
  );
}

interface SideProps {
  side: "in" | "out";
  /** The name of the element in the middle. */
  middle: string;
  neighbours: readonly Neighbour[];
  elements: ReadonlyMap<string, ElementSummary>;
  partial: boolean;
  onElement(id: string): void;
  onReveal(id: string): void;
}

function Side({ side, middle, neighbours, elements, partial, onElement, onReveal }: SideProps) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // "Show all" goes away when pressed: the focus moves to the first one it brought.
  useEffect(() => {
    if (all) list.current?.querySelectorAll<HTMLElement>(":scope > li > .deps-name")[SHOWN]?.focus();
  }, [all]);
  const shown = all ? neighbours : neighbours.slice(0, SHOWN);
  return (
    <section className={`deps-side deps-${side}`} aria-labelledby={`deps-${side}`} data-testid={`deps-${side}`}>
      <h2 id={`deps-${side}`}>
        {SIDE[side]} {neighbours.length > 0 && <span className="count">{neighbours.length}</span>}
      </h2>
      {neighbours.length === 0 ? (
        <EmptyNote>{emptySide(side, partial)}</EmptyNote>
      ) : (
        <ul ref={list}>
          {shown.map((n) => (
            <Row key={n.id} side={side} middle={middle} neighbour={n} elements={elements} onElement={onElement} onReveal={onReveal} />
          ))}
        </ul>
      )}
      {neighbours.length > shown.length && (
        <button className="small" onClick={() => setAll(true)} data-testid={`deps-${side}-all`}>
          Show all {neighbours.length}
        </button>
      )}
    </section>
  );
}

/** One neighbour: its name puts it in the middle, and a small button opens the lines of this side. */
function Row({ side, middle, neighbour: n, elements, onElement, onReveal }: Pick<SideProps, "side" | "middle" | "elements" | "onElement" | "onReveal"> & { neighbour: Neighbour }) {
  const [open, setOpen] = useState(false);
  const other = elements.get(n.id);
  const inside = other?.parentId ? elements.get(other.parentId)?.name : undefined;
  return (
    <li data-return={`${side}-${n.id}`} data-testid={`deps-${side}-${n.id}`}>
      {other ? (
        <button className="link deps-name" onClick={() => onElement(n.id)} title="Put it in the middle">
          {n.name}
        </button>
      ) : (
        <span className="deps-name">{n.name}</span>
      )}
      <p className="muted small">{other ? `${KIND_LABEL[other.kind]}${inside ? ` in ${inside}` : ""}` : "Not in the model"}</p>
      <button className="deps-lines small" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron" size={11} />
        <span className="visually-hidden">{n.name}, </span>
        {sideLinesSaid(side, n, middle)}
      </button>
      {open && (
        <ul className="deps-open">
          {n.lines.map(({ relationship: r, via }) => (
            <li key={r.id}>
              <button className="link" onClick={() => onReveal(r.id)} title="Show on the diagram" data-testid={`deps-line-${r.id}`}>
                {r.description.trim() || "No label"}
              </button>
              {(r.technology || via) && <p className="muted small">{[r.technology, via && `via ${elements.get(via)?.name ?? via}`].filter(Boolean).join(" · ")}</p>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
