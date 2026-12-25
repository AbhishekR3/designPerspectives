/**
 * Stars from 1 to 5 in steps of 0.25 (MOD-14), current or needed: whole stars by click or by the arrow keys, quarters in the number
 * field. A new value shows at once; a refused save brings the stored one back. Without `onSave` the stars are text.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { FROM_SYSTEM } from "../../../src/shared/characteristics";
import { isRated, nearestRating, RATING_COLORS } from "../colourOverlays";

const WHOLE = [1, 2, 3, 4, 5];
const BAD_RATING = "Type a number from 1 to 5 in steps of 0.25.";

/** A typed rating: empty clears it, a number is sent as a number; null when the text is not a number. */
function parseTypedRating(raw: string): { value: number | undefined } | null {
  const v = raw.trim();
  if (v === "") return { value: undefined };
  const n = Number(v);
  return Number.isFinite(n) ? { value: n } : null;
}

export function StarsField({
  kind,
  label,
  ids,
  value,
  inherited,
  onSave,
}: {
  kind: "current" | "needed";
  /** The name of the group for a screen reader, such as "Scalability, current stars". */
  label: string;
  /** What the test IDs end with. */
  ids: string;
  /** The stored value of this row. */
  value: number | undefined;
  /** Needed stars of a container that has none of its own: its system's. */
  inherited?: number;
  /** Null clears the value. Absent: the person cannot change it. */
  onSave?(v: number | null): Promise<boolean>;
}) {
  /** What was chosen and is not in `value` yet. */
  const [pending, setPending] = useState<{ v: number | null } | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  // Text that the browser could not read as a number (a number field then reports an empty value).
  const [bad, setBad] = useState(false);
  const running = useRef(0);
  const group = useRef<HTMLSpanElement>(null);
  const reset = () => {
    setTyped(null);
    setBad(false);
  };
  useEffect(() => {
    if (running.current === 0) setPending(null);
    reset();
  }, [value, inherited]);

  const own = pending ? (pending.v ?? undefined) : value;
  const shown = own ?? inherited;
  const fromSystem = own === undefined && inherited !== undefined;
  // The star that shows as chosen: a quarter shows as its nearest whole one.
  const near = isRated(shown) ? nearestRating(shown) : undefined;
  const color = kind === "current" && near !== undefined ? RATING_COLORS[near] : undefined;
  const testId = kind === "current" ? { star: "rate", field: "rating-value", bad: "rating-bad" } : { star: "need", field: "need-value", bad: "need-bad" };
  const note = fromSystem && <span className="muted small">{FROM_SYSTEM}</span>;

  if (!onSave)
    return (
      <span className={`stars-field ${kind}`}>
        <span className="visually-hidden">{label}: </span>
        {near !== undefined && (
          <span className="stars-read" style={{ color }} aria-hidden="true">
            {"★".repeat(near) + "☆".repeat(5 - near)}
          </span>
        )}
        <span className={shown === undefined ? "muted" : undefined}>{shown ?? (kind === "current" ? "not rated" : "none")}</span>
        {note}
      </span>
    );

  const save = (v: number | null) => {
    setPending({ v });
    running.current++;
    void onSave(v).then((ok) => {
      running.current--;
      if (ok) return;
      setPending(null);
      reset();
    });
  };
  /** A click on the chosen star takes it away; stars that are the system's become the part's own instead. */
  const click = (v: number) => (near === v && !fromSystem ? save(null) : save(v));
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const clear = e.key === "Delete" || e.key === "Backspace";
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? ((near ?? 0) % 5) + 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (((near ?? 1) + 3) % 5) + 1
          : e.key === "Home"
            ? 1
            : e.key === "End"
              ? 5
              : null;
    if (to === null && !clear) return;
    // Else the key also moves or deletes the box that is selected on the diagram.
    e.preventDefault();
    e.stopPropagation();
    if (to === null) {
      if (own !== undefined) save(null);
      return;
    }
    group.current?.querySelectorAll("button")[to - 1]?.focus();
    if (to !== own) save(to);
  };
  const commit = () => {
    if (bad || typed === null) return; // text that is not a number: say so and send nothing
    const p = parseTypedRating(typed);
    if (!p) return;
    setTyped(null);
    if (p.value !== own) save(p.value ?? null);
  };

  return (
    <span className={`stars-field ${kind}`}>
      <span className="stars" role="radiogroup" aria-label={label} ref={group} onKeyDown={onKey}>
        {WHOLE.map((v) => {
          const on = near !== undefined && near >= v;
          return (
            <button
              key={v}
              type="button"
              className={`star${on ? " on" : ""}`}
              style={on ? { color } : undefined}
              onClick={() => click(v)}
              role="radio"
              aria-checked={near === v}
              tabIndex={v === (near ?? 1) ? 0 : -1}
              aria-label={`${v} of 5`}
              title={`${v} of 5`}
              data-testid={`${testId.star}-${ids}-${v}`}
            >
              {on ? "★" : "☆"}
            </button>
          );
        })}
      </span>
      <input
        type="number"
        min={1}
        max={5}
        step={0.25}
        className="small rating-value"
        value={typed ?? shown ?? ""}
        aria-label={label}
        data-testid={`${testId.field}-${ids}`}
        data-unsaved={typed !== null && !bad ? "true" : undefined}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${testId.bad}-${ids}` : undefined}
        onChange={(e) => {
          setTyped(e.target.value);
          setBad(e.target.validity.badInput);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          // Takes back what was typed and is not saved, as in a text field.
          if (e.key === "Escape") reset();
        }}
      />
      {note}
      {bad && (
        <span className="error-text small stars-bad" role="alert" id={`${testId.bad}-${ids}`} data-testid={`${testId.bad}-${ids}`}>
          {BAD_RATING}
        </span>
      )}
    </span>
  );
}
