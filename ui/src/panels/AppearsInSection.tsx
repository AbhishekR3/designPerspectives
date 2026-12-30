import { useEffect, useState } from "react";
import type { AppearsIn } from "../../../src/shared/appearsIn";
import { inLens } from "../hooks/useLens";
import { LEVEL_LABEL, type Selection } from "../types";
import { Section } from "./formParts";
import type { Common } from "./panelProps";
import { EmptyNote } from "../common/Empty";

/** Entries shown before "Show all N". */
const SHOWN = 10;

/** The entry that was pressed, until the diagram it opens is shown: the panel is drawn anew there and the focus would be lost. */
let pressed: { key: string; selected: string | null; all: boolean } | null = null;

/**
 * After an entry of "Appears in" opened its diagram: the focus goes to the same entry of the panel, else (a connector has no such
 * section) to the panel's heading. Called by the screen, which lasts while the panel is replaced.
 */
export function useAppearsInFocus(diagramKey: string | undefined, selection: Selection): void {
  useEffect(() => {
    const p = pressed;
    const selected = selection && selection.type !== "nodes" ? selection.id : null;
    if (!p || diagramKey !== p.key || selected !== p.selected) return;
    pressed = null;
    // Nowhere, or at the tab, where an element's panel puts a focus that was lost with the panel before it.
    const at = document.activeElement;
    if (at && at !== document.body && !at.matches("[data-focus-home]")) return;
    const panel = document.querySelector('[data-testid="panel"]');
    const entry = panel?.querySelector<HTMLElement>(`[data-testid="appears-in-${CSS.escape(p.key)}"]`);
    if (entry) return entry.focus();
    const heading = panel?.querySelector<HTMLElement>(".panel-title") ?? panel?.querySelector<HTMLElement>(".panel-kind");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus();
  }, [diagramKey, selection]);
}

/**
 * "Appears in" (MOD-08): the diagrams an element is drawn on, or a relationship is drawn on as a line. Each entry opens that
 * diagram with the object selected (a connector entry selects nothing, so its panel shows). Levels the current lens hides
 * are left out and counted. For an element, in its "Appears in" tab, the flows have a section of their own. The buttons sit in the section's footer: its body is a fieldset that read-only disables.
 */
export function AppearsInSection({ id, element, appearsIn, lens, diagram, onOpen }: { id: string; element: boolean } & Pick<Common, "appearsIn" | "lens" | "diagram" | "onOpen">) {
  const [all, setAll] = useState(() => !!pressed?.all);
  const entries = appearsIn(id);
  const shown = entries.filter((e) => inLens(lens, e.level));
  const hidden = entries.length - shown.length;
  const list = all ? shown : shown.slice(0, SHOWN);
  const select = (e: AppearsIn) => (element ? ({ type: "node", id } as const) : e.line ? ({ type: "edge", id: e.line.edgeId } as const) : undefined);
  const entry = (e: AppearsIn) => (
    <li key={e.key}>
      <button
        className="link"
        onClick={() => {
          const to = select(e);
          pressed = { key: e.key, selected: to?.id ?? null, all };
          // A move that was refused (unsaved changes) leaves nothing to come back to.
          void onOpen(e.key, to).then((went) => {
            if (!went) pressed = null;
          });
        }}
        data-testid={`appears-in-${e.key}`}
      >
        {e.title}
        {e.key === diagram.key && " (open)"}
      </button>{" "}
      <span className="muted small">{LEVEL_LABEL[e.level]}</span>
    </li>
  );
  const isFlow = (e: AppearsIn) => element && e.level === "flow";
  const others = list.filter((e) => !isFlow(e));
  const flows = shown.filter(isFlow).length;
  // They come last, so with many diagrams none is among the first entries: then their group waits for "Show all".
  const listedFlows = list.filter(isFlow);
  const more = !all && shown.length > SHOWN && (
    <button className="link small" onClick={() => setAll(true)} data-testid="appears-in-all">
      Show all {shown.length}
    </button>
  );
  const section = (
    <Section
      title={element ? "Diagrams" : "Appears in"}
      count={shown.length - flows}
      defaultOpen={element}
      testId={element ? undefined : "appears-in"}
      footer={
        <>
          {entries.length === 0 && <EmptyNote>No diagram shows it.</EmptyNote>}
          {others.length > 0 && <ul className="rel-list">{others.map(entry)}</ul>}
          {!element && more}
          {hidden > 0 && (
            <div className="muted small" data-testid="appears-in-hidden">
              {hidden} more on {hidden === 1 ? "a level" : "levels"} this lens hides.
            </div>
          )}
        </>
      }
    >
      {null}
    </Section>
  );
  if (!element) return section;
  return (
    <div className="appears-groups" data-testid="appears-in">
      {section}
      {listedFlows.length > 0 && (
        <Section title="Flows" count={flows} footer={<ul className="rel-list">{listedFlows.map(entry)}</ul>}>
          {null}
        </Section>
      )}
      {more}
    </div>
  );
}
