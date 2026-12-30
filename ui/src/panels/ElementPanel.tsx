/**
 * The element panel. Its head says what the element is and stays above three tabs: Details (what is written about it), Connections (its
 * neighbours) and Appears in (what points at it). The actions on the element stand below every tab. All tabs stay mounted.
 */

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFocusKept } from "../hooks/useFocusKept";
import { Tabs } from "../common/Tabs";
import { ElementDetails } from "./ElementDetails";
import { ElementConnections } from "./ElementConnections";
import { ElementAppearsIn, pointingAt } from "./ElementAppearsIn";
import { neighboursOf, neighboursSaid, placesSaid } from "../common/neighbours";
import { KIND_LABEL, type ChecklistItem, type ElementSummary } from "../types";
import type { Common } from "./panelProps";
import { HiddenNote, Visibility } from "../common/Visibility";
import { elementSeen } from "../common/visibilityText";
import { HIDDEN_LINKS, VISIBLE_ONLY } from "../../../src/shared/hidingWords";

/** The tab of the element panel. It is kept above the panel, so that it stays from box to box. */
export type ElementTab = "details" | "connections" | "appears-in";

interface Props extends Common {
  element: ElementSummary;
  tab: ElementTab;
  onTab(tab: ElementTab): void;
  /** The checklist's items, and how to bring one into sight on its card. */
  tasks: readonly ChecklistItem[];
  onOpenTask(id: string): void;
}

/** The panel of another element is a new one: the keyboard was in the one that went away. */
let keyboardLeft = false;

export function ObjectPanel({ element, tab, onTab, tasks, onOpenTask, ...p }: Props) {
  const { state, lens, diagram } = p;
  // What had the keyboard here can go away with a link to another element or with a deleted line: it goes on at the tab that is shown.
  const root = useRef<HTMLDivElement>(null);
  useFocusKept(root, true);
  useLayoutEffect(() => {
    const panel = root.current;
    if (keyboardLeft && document.activeElement === document.body) panel?.querySelector<HTMLElement>("[data-focus-home]")?.focus({ preventScroll: true });
    keyboardLeft = false;
    return () => {
      keyboardLeft = !!panel?.contains(document.activeElement);
    };
  }, []);
  const has = (s: (typeof lens.visibleSections)[number]) => lens.visibleSections.includes(s);
  const parent = element.parentId ? state.elements.find((e) => e.id === element.parentId) : null;
  const neighbours = useMemo(() => neighboursOf(state.elements, state.relationships, element.id), [state.elements, state.relationships, element.id]);
  const drill = element.kind === "softwareSystem" ? `containers-${element.id}` : element.kind === "container" ? `components-${element.id}` : null;
  // Same rule as the rest of this panel: nothing is edited in a version the person cannot change, or on a removed (ghost) box.
  const editable = !state.readOnly && !diagram.nodes.find((n) => n.id === element.id)?.ghost;
  const seen = elementSeen(state, element.id);
  const pointing = pointingAt(element.id, p.appearsIn, lens, state, diagram, tasks);

  return (
    <div className="panel-body" data-testid="object-panel" data-spot={`element:${element.id}`} tabIndex={-1} ref={root}>
      <div className="panel-kind panel-kind-row">
        <span>
          {KIND_LABEL[element.kind]}
          {parent && <span className="muted"> in {parent.name}</span>} {seen && <Visibility seen={seen} focusable testId="element-seen" />}
        </span>
        <span className="row">
          {p.onAsk && (
            <button className="ghost tiny" onClick={() => p.onAsk!({ element: element.id })} title="Ask BMO a question about this (opens the chat)" data-testid="ask-element">
              Ask
            </button>
          )}
          {p.onExplain && (
            <button className="ghost tiny" onClick={() => p.onExplain!({ element: element.id }, element.name)} title="Ask BMO to explain this" data-testid="explain-element">
              Explain
            </button>
          )}
        </span>
      </div>
      {state.partial?.elements.includes(element.id) && <HiddenNote words={HIDDEN_LINKS} testId="element-hidden-links" />}
      {/* Above every tab, also above the name field of Details: the tabs stay where they are when another one is picked. */}
      <h2 className="panel-title">{element.name}</h2>
      <Tabs
        label={`About ${element.name}`}
        current={tab}
        onPick={onTab}
        tabs={[
          { id: "details", label: "Details", panel: <ElementDetails {...p} element={element} editable={editable} /> },
          {
            id: "connections",
            label: "Connections",
            count: neighbours.length,
            said: `${neighboursSaid(neighbours.length)}${state.partial ? `, ${VISIBLE_ONLY}` : ""}`,
            panel: (
              <ElementConnections
                element={element}
                neighbours={neighbours}
                state={state}
                users={p.usedBy(element.id)}
                onReveal={p.onReveal}
                onOpenDependencies={() => p.onOpenDependencies(element.id)}
                editable={editable}
                showTechnology={has("technology")}
                mutate={p.mutate}
              />
            ),
          },
          {
            id: "appears-in",
            label: "Appears in",
            count: pointing.count,
            said: `${placesSaid(pointing.count)}${state.partial ? `, ${VISIBLE_ONLY}` : ""}`,
            panel: <ElementAppearsIn {...p} element={element} pointing={pointing} onOpenTask={onOpenTask} />,
          },
        ]}
      />
      <div className="panel-actions">
        {drill && <button onClick={() => p.onOpen(drill)}>Open {element.kind === "softwareSystem" ? "containers" : "components"}</button>}
        {element.kind === "softwareSystem" && <button onClick={() => p.onOpen(`context-${element.id}`)}>Open context</button>}
        {!state.readOnly && (
          <button onClick={() => p.onDuplicate(element.id)} data-testid="duplicate-element">
            Duplicate
          </button>
        )}
        {(element.kind === "container" || element.kind === "component") && !state.readOnly && !diagram.compare?.removed && !diagram.nodes.find((n) => n.id === element.id)?.ghost && (
          <button onClick={() => p.onMove(element.id)} title={`Move to another ${element.kind === "container" ? "software system" : "container"}`} data-testid="move-element">
            Move to…
          </button>
        )}
        {!state.readOnly && (
          <button className="danger" data-testid="delete-element" onClick={() => p.onDeleteElement(element.id)}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
