/**
 * Stars that are set by pointing and clicking (MOD-14), on the characteristics page: pointing at them, or an arrow key, only shows a
 * value, in steps of a quarter; a click, a tap or Enter saves it. The element's panel has `StarsField`, with its number field.
 */

import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { FROM_SYSTEM, isStars, STARS_MAX, STARS_MIN } from "../../../src/shared/characteristics";
import { nearestRating } from "../colourOverlays";
import { useColours } from "../hooks/useTheme";
import { filledPart, starsAt, starsText, stepStars } from "./characteristicsText";
import { useChosen } from "./chosen";
import { StarsField } from "./StarsField";

/** Five stars side by side, each in a field of 21 by 21: one path, because a table draws up to 800 of them. `filledPart` knows this drawing. */
const STARS = [0, 1, 2, 3, 4].map((i) => `M${10.5 + 21 * i} 1.9l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2-4.5-4.4 6.2-.9z`).join("");

interface Props {
  kind: "current" | "needed";
  /** The name of the slider for a screen reader, such as "Scalability, current stars". */
  label: string;
  /** What the stars are of, for the button that takes them away, such as "Scalability". */
  of: string;
  /** What the test IDs end with. */
  ids: string;
  /** The stored value of this row. */
  value: number | undefined;
  /** Needed stars of a container that has none of its own: its system's. */
  inherited?: number;
  /** Null clears the value. */
  onSave(v: number | null): Promise<boolean>;
}

/** Without `onSave` the person cannot change them, and they are text. */
export function StarsPick({ onSave, ...props }: Omit<Props, "onSave"> & { onSave?: Props["onSave"] }) {
  // Two components, so that a value which only shows does not outlive the stars it was shown on.
  return onSave ? <SettableStars {...props} onSave={onSave} /> : <StarsField kind={props.kind} label={props.label} ids={props.ids} value={props.value} inherited={props.inherited} />;
}

function SettableStars({ kind, label, of, ids, value, inherited, onSave }: Props) {
  const colours = useColours();
  const { value: own, choose } = useChosen(value);
  /** Two values that are not set, which know nothing of each other: what the keys chose, which Enter sets, and what the pointer is over, which shows as long as it is there. */
  const [keyed, setKeyed] = useState<number | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const stars = useRef<HTMLSpanElement>(null);
  /** The value that a click sets: the one under the pointer, because the place a click reports itself can be rounded into another quarter. */
  const under = useRef<number | null>(null);
  /** A pointer went down on the stars and was not let go elsewhere: a click with none before it is a screen reader's, which has a place only by chance. */
  const pressed = useRef(false);

  const asked = pointed ?? keyed;
  const shown = asked ?? own ?? inherited;
  const pending = asked !== null && asked !== own;
  const fromSystem = !pending && own === undefined && inherited !== undefined;
  // For the keyboard and a screen reader the stars have the value that is set, or the one the keys chose: never the pointer's.
  const said = keyed ?? own ?? inherited;
  const unsaved = keyed !== null && keyed !== own;
  const color = kind === "current" && isStars(shown) ? colours.rating[nearestRating(shown)] : undefined;
  const testId = kind === "current" ? { stars: "rate", number: "rating-value", clear: "rating-clear" } : { stars: "need", number: "need-value", clear: "need-clear" };

  const forget = () => {
    under.current = null;
    setKeyed(null);
    setPointed(null);
  };
  const save = (v: number | null) => {
    forget();
    // Stars that are the system's have no `own`: a click on the same number makes them the part's.
    if ((v ?? undefined) !== own) choose(v ?? undefined, onSave(v));
  };
  /** Enter, Space, or a click that a screen reader makes, which has no place: what the keys chose is set, else the system's stars become the part's. */
  const apply = () => {
    if (said !== undefined) save(said);
  };
  const askByKey = (value: number) => {
    // The pointer may still be here: a click without a move sets what shows now.
    under.current = value;
    setPointed(null);
    setKeyed(value);
  };
  const at = (e: MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return starsAt((e.clientX - box.left) / box.width);
  };
  const onMove = (e: PointerEvent) => {
    // A finger does not point: it scrolls the table, or it taps.
    if (e.pointerType === "touch") return;
    under.current = at(e);
    setPointed(under.current);
  };
  const onLeave = () => {
    under.current = null;
    setPointed(null);
  };
  const onDown = (e: PointerEvent) => {
    pressed.current = e.button === 0;
    // Leaving the stars ends nothing: a finger and some pens leave before their click comes, and a mouse can come back.
    window.addEventListener(
      "pointerup",
      (up) => {
        if (!stars.current?.contains(document.elementFromPoint(up.clientX, up.clientY))) pressed.current = false;
      },
      { once: true },
    );
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // With nothing to take back the key is the page's.
    if (e.key === "Escape" && !unsaved) return;
    const steps = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 4, PageDown: -4 }[e.key];
    if (steps) askByKey(stepStars(said, steps));
    else if (e.key === "Home") askByKey(STARS_MIN);
    else if (e.key === "End") askByKey(STARS_MAX);
    else if (e.key === "Enter" || e.key === " ") apply();
    else if (e.key === "Delete" || e.key === "Backspace") save(null);
    else if (e.key === "Escape") forget();
    else return;
    // Else the key also moves or deletes the box that is selected on the diagram.
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <span className={`stars-pick ${kind}${pending ? " pending" : ""}`}>
      <span
        ref={stars}
        className="stars-row"
        role="slider"
        tabIndex={0}
        aria-label={label}
        // A slider has to have a value: 0 is "not rated", which its text says.
        aria-valuemin={0}
        aria-valuemax={STARS_MAX}
        // A value on disk can be off the scale: what is said here has to be on it.
        aria-valuenow={isStars(said) ? Math.min(said, STARS_MAX) : 0}
        aria-valuetext={starsText(kind, said, { pending: unsaved, fromSystem: !unsaved && own === undefined && inherited !== undefined })}
        // Then Escape takes the value back and leaves the page open (`usePageEscape`).
        data-unsaved={unsaved ? "true" : undefined}
        data-testid={`${testId.stars}-${ids}`}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={onDown}
        onPointerCancel={() => (pressed.current = false)}
        onClick={(e) => {
          const placed = pressed.current && e.detail !== 0;
          pressed.current = false;
          if (!placed) return apply();
          const v = under.current ?? at(e);
          save(v);
          // A second click without a move is on the same place.
          under.current = v;
        }}
        onKeyDown={onKey}
        onBlur={() => (pointed === null ? forget() : setKeyed(null))}
      >
        <svg viewBox="0 0 105 21" aria-hidden="true">
          <path d={STARS} />
        </svg>
        <svg viewBox="0 0 105 21" aria-hidden="true" className="stars-full" style={{ color, clipPath: `inset(0 ${100 - filledPart(shown) * 100}% 0 0)` }}>
          <path d={STARS} />
        </svg>
      </span>
      <span className="stars-set">
        {/* The slider says it. */}
        <span className={`stars-number${shown === undefined ? " muted" : ""}`} aria-hidden="true" data-testid={`${testId.number}-${ids}`}>
          {shown ?? "–"}
        </span>
        {own !== undefined && (
          <button
            type="button"
            className="stars-clear"
            aria-label={`Take the ${kind} stars away: ${of}`}
            title={`Take the ${kind} stars away`}
            onClick={() => {
              // The button goes with the stars: the focus stays beside it.
              stars.current?.focus({ preventScroll: true });
              save(null);
            }}
            data-testid={`${testId.clear}-${ids}`}
          >
            ×
          </button>
        )}
      </span>
      {fromSystem && (
        <span className="muted small" aria-hidden="true">
          {FROM_SYSTEM}
        </span>
      )}
    </span>
  );
}
