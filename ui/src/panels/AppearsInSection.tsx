import { useState } from "react";
import type { AppearsIn } from "../../../src/shared/appearsIn";
import { inLens } from "../hooks/useLens";
import { LEVEL_LABEL } from "../types";
import { Section } from "./formParts";
import type { Common } from "./panelProps";

/** Entries shown before "Show all N". */
const SHOWN = 10;

/**
 * "Appears in" (MOD-08): the diagrams an element is drawn on, or a relationship is drawn on as a line. Each entry opens that
 * diagram with the object selected (a connector entry selects nothing, so its panel shows). Levels the current lens hides
 * are left out and counted. The buttons sit in the section's footer: its body is a fieldset that read-only disables.
 */
export function AppearsInSection({ id, element, appearsIn, lens, diagram, onOpen }: { id: string; element: boolean } & Pick<Common, "appearsIn" | "lens" | "diagram" | "onOpen">) {
  const [all, setAll] = useState(false);
  const entries = appearsIn(id);
  const shown = entries.filter((e) => inLens(lens, e.level));
  const hidden = entries.length - shown.length;
  const list = all ? shown : shown.slice(0, SHOWN);
  const select = (e: AppearsIn) => (element ? ({ type: "node", id } as const) : e.line ? ({ type: "edge", id: e.line.edgeId } as const) : undefined);
  return (
    <Section
      title="Appears in"
      count={shown.length}
      testId="appears-in"
      footer={
        <>
          {entries.length === 0 && <div className="empty-note">No diagram shows it</div>}
          {list.length > 0 && (
            <ul className="rel-list">
              {list.map((e) => (
                <li key={e.key}>
                  <button className="link" onClick={() => onOpen(e.key, select(e))} data-testid={`appears-in-${e.key}`}>
                    {e.title}
                  </button>{" "}
                  <span className="muted small">
                    {LEVEL_LABEL[e.level]}
                    {e.key === diagram.key && " (open)"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!all && shown.length > SHOWN && (
            <button className="link small" onClick={() => setAll(true)} data-testid="appears-in-all">
              Show all {shown.length}
            </button>
          )}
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
}
