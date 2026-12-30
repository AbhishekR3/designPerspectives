import { useId, useRef, useState, type KeyboardEvent } from "react";
import { keyDots } from "../common/diagramKey";
import { KEY_GROUP_TITLE, KEY_GROUPS, type KeyGroup, type KeyRow } from "../common/keyTypes";
import { othersOpen, useDismiss } from "../common/useDismiss";
import { typingNow } from "../panels/formParts";
import { useColours } from "../hooks/useTheme";
import { KeySample } from "./KeySample";

/** The keys that scroll the rows. They stay here: a selected box would move with the arrows. */
const SCROLLS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
/** What the number beside a row counts, for one and for more: said to a screen reader. */
const COUNTED: Partial<Record<KeyGroup, [string, string]>> = { colours: ["box", "boxes"], lines: ["line", "lines"], changes: ["box or line", "boxes and lines"] };

/**
 * Bottom left of the canvas, on every diagram: what the boxes, lines, colours and marks that are drawn mean (`diagramKey`), and the switch
 * for the colours a diagram has by itself (lines by connection kind, a pipeline's own colour, a tint per kind of box). Below it the switch
 * for the focus on the selected box, which belongs to the app and so has no row.
 */
export function DiagramKey({
  rows,
  colourful,
  setColourful,
  focusOn,
  setFocusOn,
}: {
  rows: readonly KeyRow[];
  colourful: boolean;
  setColourful(v: boolean): void;
  focusOn: boolean;
  setFocusOn(v: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const inside = (): boolean => !!ref.current?.contains(document.activeElement);
  // The dock and the palette stand above the card: were it to close when one of them is pressed, they would move away from under the click.
  const ref = useDismiss<HTMLDivElement>(
    open,
    (why) => {
      // Escape inside the card would take the focus with it.
      if (why === "escape" && (inside() || document.activeElement === document.body)) button.current?.focus();
      setOpen(false);
    },
    ".left-stack",
    // Escape is for what the person is in. For the card that is the card, nothing, or the diagram and what stands above the card: but not the name of a
    // box just added there, and not while something else is open.
    (): boolean => {
      // The help card lies above the diagram and goes first.
      if (document.querySelector(".help-card")) return true;
      const at = document.activeElement;
      if (inside()) return false;
      if (at && at !== document.body && (typingNow() || !at.closest(".canvas, .left-stack"))) return true;
      return othersOpen();
    },
  );
  const id = useId();
  const colours = useColours();
  const dots = colourful ? keyDots(rows, colours).slice(0, 4) : [];
  const groups = KEY_GROUPS.map((g) => ({ g, rows: rows.filter((r) => r.group === g) })).filter((x) => x.rows.length > 0);
  const keepArrows = (e: KeyboardEvent) => {
    if (SCROLLS.has(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
  };
  return (
    <div className="diagram-key" ref={ref} data-testid="diagram-key" data-occludes="bottom">
      <button
        ref={button}
        className={`float-btn${open ? " on" : ""}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={open ? `${id}-card` : undefined}
        title="What the boxes, lines and colours of this diagram mean"
        data-testid="key-toggle"
      >
        {(dots.length > 0 || !colourful) && (
          <span className="diagram-key-dots" aria-hidden="true">
            {dots.map((c) => (
              <span className="dot" key={c} style={{ background: c }} />
            ))}
            {!colourful && <span className="dot none" />}
          </span>
        )}
        Key
      </button>
      {open && (
        <div className="float diagram-key-card" id={`${id}-card`} role="dialog" aria-label="Key of this diagram">
          <div className="diagram-key-switches">
            <label className="diagram-key-switch">
              <input type="checkbox" checked={colourful} onChange={(e) => setColourful(e.target.checked)} data-testid="colour-switch" />
              Colour by kind
            </label>
            {/* The samples stand beside the switch, not in its name. */}
            <div className="diagram-key-focus">
              <label className="diagram-key-switch">
                <input type="checkbox" checked={focusOn} onChange={(e) => setFocusOn(e.target.checked)} aria-describedby={`${id}-ways`} data-testid="focus-switch" />
                Focus on the selected box
              </label>
              <span className="diagram-key-ways muted small" id={`${id}-ways`}>
                {(["in", "out"] as const).map((way) => (
                  <span key={way}>
                    <svg width="18" height="8" viewBox="0 0 18 8" aria-hidden="true">
                      <path d="M1 4 H11" stroke={way === "in" ? colours.lineIn : colours.lineOut} strokeWidth="2.2" />
                      <path d="M10 0 L17 4 L10 8 Z" fill={way === "in" ? colours.lineIn : colours.lineOut} />
                    </svg>
                    {way}
                  </span>
                ))}
              </span>
            </div>
          </div>
          {/* Nothing in the rows takes the focus, so the list does: it can be longer than the card. */}
          <div className="diagram-key-rows" role="group" aria-label="What is on this diagram" tabIndex={0} onKeyDown={keepArrows} data-testid="key-rows">
            {groups.map(({ g, rows: list }) => (
              <div key={g} className="diagram-key-group">
                <h3 className="diagram-key-head" id={`${id}-${g}`}>
                  {KEY_GROUP_TITLE[g]}
                </h3>
                <ul className="diagram-key-list" role="list" aria-labelledby={`${id}-${g}`}>
                  {list.map((r) => (
                    <li className="diagram-key-row" key={r.id} data-testid={`key-row-${r.id}`}>
                      <KeySample sample={r.sample} colours={colours} />
                      <span>
                        {r.label}{" "}
                        {r.n !== undefined && (
                          <span className="n">
                            {r.n}
                            <span className="visually-hidden"> {COUNTED[g]?.[r.n === 1 ? 0 : 1]}</span>
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {rows.length === 0 && <p className="diagram-key-help muted small">Nothing is drawn on this diagram.</p>}
            <p className="diagram-key-help muted small">
              {colourful && "A line with no kind takes one from its technology when that names one (HTTPS, SQL, Kafka, SFTP). "}
              An overlay, or a colour set by hand, comes first. What is set by hand has no meaning that dp knows, so it is not in this key.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
