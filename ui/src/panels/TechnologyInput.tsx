import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { TechName } from "../common/TechLogo";
import { offered } from "./tagText";

/** The space between the field and its list, how high the list gets at most, and how narrow: a column of a table can be narrower than a name. */
const GAP = 4;
const HIGHEST = 260;
const NARROWEST = 200;

type Place = { left: number; width: number; maxHeight: number } & ({ top: number } | { bottom: number });

/** Where the list stands: below the field, or above it where that has more room. It is fixed to the window, so that no panel or table around it cuts it. */
function placeBy(field: DOMRect): Place {
  const below = window.innerHeight - field.bottom - GAP * 2;
  const above = field.top - GAP * 2;
  const side = below >= Math.min(HIGHEST, above) ? { top: field.bottom + GAP } : { bottom: window.innerHeight - field.top + GAP };
  const width = Math.max(field.width, NARROWEST);
  return { left: Math.max(0, Math.min(field.left, window.innerWidth - width - GAP)), width, maxHeight: Math.min(HIGHEST, Math.max(below, above)), ...side };
}

/**
 * The field in which a technology is typed, with a list of those that hold what is typed, each with its logo. A list of dp's own, because
 * that of the browser has no pictures. What is typed counts: Enter and a comma add it as it is, unless the arrow keys went to a name in the list.
 */
export function TechnologyInput({
  input,
  label,
  text,
  onText,
  known,
  chosen,
  onAdd,
  onBackspace,
  placeholder,
  describedBy,
  partFocus = false,
  testId,
}: {
  input?: RefObject<HTMLInputElement | null>;
  label: string;
  text: string;
  onText(text: string): void;
  /** The names that the list offers first; behind them come those with a logo. */
  known: readonly string[];
  /** The names that are there already: they are not offered. */
  chosen: readonly string[];
  onAdd(name: string): void;
  /** Backspace in the empty field. */
  onBackspace?(): void;
  placeholder: string;
  describedBy?: string;
  /** It takes the focus for the part around it (`common/spot.ts`). */
  partFocus?: boolean;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const own = useRef<HTMLInputElement>(null);
  const field = input ?? own;
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const names = useMemo(() => (open ? offered(known, chosen, text) : []), [open, known, chosen, text]);
  const shown = names.length > 0;
  const on = at === null ? -1 : names.indexOf(at);

  const close = () => {
    setOpen(false);
    setAt(null);
  };
  const add = (name: string) => {
    close();
    onAdd(name);
  };

  useLayoutEffect(() => {
    if (!shown) return;
    const put = () => {
      const chips = field.current?.closest(".chips") ?? field.current;
      if (chips) setPlace(placeBy(chips.getBoundingClientRect()));
    };
    put();
    // It stays with the field when the page around it is scrolled.
    const moved = (e: Event) => e.target !== list.current && put();
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", put);
    };
  }, [shown, field]);
  useEffect(() => {
    if (on >= 0) list.current?.children[on]?.scrollIntoView({ block: "nearest" });
  }, [on]);

  return (
    <>
      <input
        ref={field}
        className="chip-input edit-only"
        role="combobox"
        aria-expanded={shown}
        aria-controls={shown ? `${id}list` : undefined}
        aria-autocomplete="list"
        aria-activedescendant={on >= 0 ? `${id}${on}` : undefined}
        autoComplete="off"
        // Escape closes the list and nothing around it.
        data-own-escape={shown || undefined}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          onText(e.target.value);
          setOpen(true);
          setAt(null);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          // 229: in Safari the Enter that ends a composition comes after its end.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            const step = e.key === "ArrowDown" ? 1 : -1;
            const all = shown ? names : offered(known, chosen, text);
            setOpen(true);
            // From the field to the first name or the last one, and from the last one back to the field.
            const next = on < 0 ? (step > 0 ? 0 : all.length - 1) : on + step;
            setAt(all[next] ?? null);
          } else if (e.key === "Enter" && on >= 0) {
            add(names[on]!);
            // Around it Enter in an empty field means that somebody is done.
            e.stopPropagation();
          } else if (e.key === "Enter" || e.key === ",") add(text);
          else if (e.key === "Escape" && shown) {
            close();
            e.stopPropagation();
          } else {
            if (e.key === "Backspace" && !text) onBackspace?.();
            return;
          }
          e.preventDefault();
        }}
        onBlur={() => add(text)}
        aria-label={label}
        aria-describedby={describedBy}
        data-part-focus={partFocus || undefined}
        data-testid={testId}
      />
      {shown && (
        // `data-menu`: a page around it leaves Escape to it.
        <ul
          className="suggestions"
          role="listbox"
          id={`${id}list`}
          aria-label="Known technologies"
          ref={list}
          style={place ?? undefined}
          // The field keeps the focus: leaving it would add what is typed. Also when it is the scroll bar that is pressed, or the space around the names.
          onMouseDown={(e) => e.preventDefault()}
          data-menu
          data-testid={testId && `${testId}-list`}
        >
          {names.map((name, i) => (
            <li key={name} id={`${id}${i}`} role="option" aria-selected={i === on} className={i === on ? "on" : undefined} onClick={() => add(name)}>
              <TechName name={name} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
