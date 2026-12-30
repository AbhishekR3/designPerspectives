/** The Appears in tab of the element panel: what points at the element, each a link that goes there. */

import { useStickyUi } from "../canvas/stickyState";
import { canHoldStickies } from "../canvas/anchors";
import { EmptyNote } from "../common/Empty";
import { VisibleOnly } from "../common/Visibility";
import { inLens } from "../hooks/useLens";
import type { AppState, ChecklistItem, Diagram, ElementSummary, Lens, Sticky } from "../types";
import { AppearsInSection } from "./AppearsInSection";
import { DecisionSection, RecordDecision } from "./DecisionSection";
import { Section } from "./formParts";
import type { Common } from "./panelProps";
import { firstLine } from "./stickyText";

/** What points at an element in the version and on the diagram shown. */
export interface Pointing {
  /** Diagrams and flows that any lens could list: with none the group is not shown. */
  drawn: number;
  decisions: number;
  stickies: readonly Sticky[];
  /** Open ones first. */
  tasks: readonly ChecklistItem[];
  /** What the tab counts: what is listed, so without the diagrams that the lens hides. */
  count: number;
}

const waiting = (t: ChecklistItem) => t.status === "open" || t.status === "wrong";

export function pointingAt(id: string, appearsIn: Common["appearsIn"], lens: Lens, state: AppState, diagram: Diagram, items: readonly ChecklistItem[]): Pointing {
  const entries = appearsIn(id);
  const decisions = state.decisions.filter((d) => d.affects.includes(id)).length;
  const stickies = canHoldStickies(diagram) ? (diagram.stickies ?? []).filter((s) => s.on === id) : [];
  // The rows of design reviews are not listed on the card either: a review has them.
  const tasks = items.filter((i) => !i.review && i.target?.type === "element" && i.target.id === id).sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
  return { drawn: entries.length, decisions, stickies, tasks, count: entries.filter((e) => inLens(lens, e.level)).length + decisions + stickies.length + tasks.length };
}

const TASK_STATE: Record<ChecklistItem["status"], string> = { open: "open", done: "done", skipped: "does not apply", wrong: "wrong" };

export function ElementAppearsIn({ element, pointing, onOpenTask, ...p }: Common & { element: ElementSummary; pointing: Pointing; onOpenTask(id: string): void }) {
  const { state, diagram } = p;
  const stickyUi = useStickyUi();
  const { drawn, decisions, stickies, tasks } = pointing;
  const about = { id: element.id, name: element.name, state, mutate: p.mutate, onOpenDecision: p.onOpenDecision };
  return (
    <>
      <VisibleOnly on={!!state.partial} testId="appears-in-visible-only" />
      {drawn + decisions + stickies.length + tasks.length === 0 && <EmptyNote testId="appears-in-empty">No diagram, flow, decision, sticky note or checklist item points at this yet.</EmptyNote>}
      {drawn > 0 && <AppearsInSection id={element.id} element appearsIn={p.appearsIn} lens={p.lens} diagram={diagram} onOpen={p.onOpen} />}
      {decisions > 0 ? <DecisionSection {...about} /> : !state.readOnly && <RecordDecision {...about} />}
      {stickies.length > 0 && (
        <Section
          title="Sticky notes on this diagram"
          count={stickies.length}
          testId="appears-stickies"
          footer={
            <ul className="rel-list">
              {stickies.map((s) => (
                <li key={s.id}>
                  <button className="link" onClick={() => stickyUi.requestFocus(s.id)} title="Show this sticky note on the diagram" data-testid={`appears-sticky-${s.id}`}>
                    {firstLine(s.text) || "(empty)"}
                  </button>
                </li>
              ))}
            </ul>
          }
        >
          {null}
        </Section>
      )}
      {tasks.length > 0 && (
        <Section
          title="Checklist"
          count={tasks.length}
          testId="appears-tasks"
          footer={
            <ul className="rel-list">
              {tasks.map((t) => (
                <li key={t.id}>
                  <button className="link" onClick={() => onOpenTask(t.id)} title="Show this item on the checklist" data-testid={`appears-task-${t.id}`}>
                    {t.text}
                  </button>{" "}
                  <span className="muted small">{TASK_STATE[t.status]}</span>
                </li>
              ))}
            </ul>
          }
        >
          {null}
        </Section>
      )}
    </>
  );
}
