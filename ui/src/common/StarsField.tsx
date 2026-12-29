/**
 * Stars from 1 to 5 in steps of 0.25 (MOD-14), current or needed: whole stars by click or by the arrow keys, quarters in the number
 * field. A new value shows at once; a refused save brings the stored one back. Without `onSave` the stars are text.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { FROM_SYSTEM } from "../../../src/shared/characteristics";
import { isRated, nearestRating } from "../colourOverlays";
import { useColours } from "../hooks/useTheme";
import { arrowStar, clickedStars, noNumber } from "./characteristicsText";
import { useChosen } from "./chosen";
import { forgetTyped, useSavedHere } from "./leaveField";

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
  const colours = useColours();
  const { value: own, choose } = useChosen(value);
  const [typed, setTyped] = useState<string | null>(null);
  // Text that the browser could not read as a number (a number field then reports an empty value).
  const [bad, setBad] = useState(false);
  const group = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { savedHere, setSavedHere, left } = useSavedHere(field);
  const badId = useId();
  const reset = () => {
    // Such text is not in the field's value, so showing the stored one would leave it standing.
    if (bad && field.current) field.current.value = "";
    setTyped(null);
    setBad(false);
  };
  useEffect(() => {
    // A save made before must not take away what is being typed now.
    if (document.activeElement !== field.current) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another stored value counts, not another `bad`
  }, [value, inherited]);

  const shown = own ?? inherited;
  const fromSystem = own === undefined && inherited !== undefined;
  // The star that shows as chosen: a quarter shows as its nearest whole one.
  const near = isRated(shown) ? nearestRating(shown) : undefined;
  const color = kind === "current" && near !== undefined ? colours.rating[near] : undefined;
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
    const saved = onSave(v);
    choose(v ?? undefined, saved);
    return saved;
  };
  /** A click on the star that is set takes it away; stars that are the system's become the part's own instead. By keyboard Delete does that: Space chooses, as in any radio group. */
  const click = (v: number, byKey: boolean) => {
    if (!byKey) void save(clickedStars(own, v));
    else if (v !== own) void save(v);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const clear = e.key === "Delete" || e.key === "Backspace";
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? arrowStar(isRated(shown) ? shown : undefined, true)
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? arrowStar(isRated(shown) ? shown : undefined, false)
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
      if (own !== undefined) void save(null);
      return;
    }
    group.current?.querySelectorAll("button")[to - 1]?.focus();
    if (to !== own) void save(to);
  };
  const commit = () => {
    if (bad || typed === null) return; // text that is not a number: say so and send nothing
    const p = parseTypedRating(typed);
    if (!p) return;
    setTyped(null);
    if (field.current) forgetTyped(field.current);
    if (p.value === own) return;
    setSavedHere(true);
    void save(p.value ?? null).then((ok) => ok || setSavedHere(false));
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
              onClick={(e) => click(v, e.detail === 0)}
              role="radio"
              aria-checked={shown === v}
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
        ref={field}
        type="number"
        min={1}
        max={5}
        step={0.25}
        className="small rating-value"
        value={typed ?? shown ?? ""}
        aria-label={`${label}, as a number`}
        data-testid={`${testId.field}-${ids}`}
        data-unsaved={typed !== null || bad ? "true" : undefined}
        // Then Ctrl/Cmd+Z takes that save back, as after a click on a star.
        data-saved={savedHere && typed === null && !bad ? "true" : undefined}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? badId : undefined}
        // Not onChange: text that is no number leaves the value of an empty field empty, which is no change to it.
        onInput={(e) => {
          const { value: text, validity } = e.currentTarget;
          setTyped(text);
          setBad(noNumber({ value: text, badInput: validity.badInput }, (e.nativeEvent as InputEvent).inputType));
        }}
        onBlur={() => {
          commit();
          left();
        }}
        onKeyDown={(e) => {
          // Saves and stays, so that the next Tab and Escape start from here.
          if (e.key === "Enter") commit();
          // Takes back what was typed and is not saved, as in a text field.
          if (e.key === "Escape") reset();
        }}
      />
      {note}
      {bad && (
        <span className="error-text small stars-bad" role="alert" id={badId} data-testid={`${testId.bad}-${ids}`}>
          {BAD_RATING}
        </span>
      )}
    </span>
  );
}
