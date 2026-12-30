/**
 * A cell of a table that is text until it is pressed and then holds the element panel's own field, with its rules and its save. The keyboard
 * stays in the cell: Enter saves and Escape brings the old text back, and both leave the focus on it. Tab, or a press elsewhere, saves too.
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { TagInput, TextField } from "../panels/formParts";
import { useChosen } from "./chosen";
import { Icon } from "./icons";
import { Technologies } from "./TechLogo";

/** Nothing is stored there. In words for a screen reader. */
export const Nothing = () => (
  <>
    <span className="muted" aria-hidden="true">
      —
    </span>
    <span className="visually-hidden">not set</span>
  </>
);

interface CellProps {
  /** What a press edits, for example "description of Web Application". */
  what: string;
  /** What the cell shows while it is text. */
  children: ReactNode;
  /** What stands in the cell has a use of its own (a link): a small button beside it starts the edit then. */
  beside?: boolean;
  testId: string;
  field: ReactNode;
}

function Cell({ what, children, beside = false, testId, field }: CellProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Closed by a key: the focus goes back to the cell. */
  const back = useRef(false);
  const close = (byKey: boolean) => {
    back.current = byKey;
    setOpen(false);
  };

  useLayoutEffect(() => {
    if (!open) {
      if (back.current) button.current?.focus();
      back.current = false;
      return;
    }
    const at = box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("textarea, input");
    at?.focus();
    // A long text goes on at its end; a short one is mostly written anew.
    if (at instanceof HTMLTextAreaElement) at.setSelectionRange(at.value.length, at.value.length);
    else at?.select();
  }, [open]);

  // A press elsewhere leaves the field, and the rows below move up when it goes. So it goes once the press has ended: else what was pressed
  // is not under the pointer any more, and the press is lost.
  const pressed = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    if (!open) return;
    left.current = false;
    const field = box.current;
    // A tag that is half typed is added as the field is left, which can make it higher: it keeps its size too until the press has ended.
    const hold = (height: string) => field && Object.assign(field.style, { height, overflow: height && "hidden" });
    const down = (e: PointerEvent) => {
      pressed.current = true;
      if (field && !(e.target instanceof Node && field.contains(e.target))) hold(`${field.offsetHeight}px`);
    };
    const up = () => {
      pressed.current = false;
      if (left.current) window.setTimeout(() => setOpen(false));
      else hold("");
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      pressed.current = false;
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, [open]);

  if (open) {
    const onKey = (e: KeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing) return;
      const typed = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ? e.target : null;
      if (e.key === "Escape") {
        // Tags: what is half typed goes with the field, and those that were added stay.
        if (typed?.closest(".chips")) e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === "Enter" && typed && !(e.shiftKey && typed instanceof HTMLTextAreaElement)) {
        // Enter adds the tag that is typed. With nothing typed the cell is done.
        if (!typed.closest(".chips") || !typed.value.trim()) close(true);
      }
    };
    return (
      <div
        ref={box}
        className="cell-field"
        data-own-escape
        onKeyDown={onKey}
        // A button in the field (the "×" of a tag) leaves the focus where it is, also in a browser that gives a pressed button none.
        onMouseDown={(e) => e.target instanceof Element && e.target.closest("button") && e.preventDefault()}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return;
          // Ctrl/Cmd+S leaves the field and enters it again in one go (`saveByLeaving`): a microtask runs after both.
          queueMicrotask(() => {
            if (box.current?.contains(document.activeElement)) return;
            left.current = true;
            if (!pressed.current) setOpen(false);
          });
        }}
      >
        {field}
      </div>
    );
  }
  const edit = { ref: button, type: "button" as const, onClick: () => setOpen(true), "data-testid": testId };
  if (beside)
    return (
      <>
        {children}
        <button {...edit} className="ghost cell-pencil" aria-label={`Edit ${what}`} title={`Edit ${what}`}>
          <Icon name="edit" size={12} />
        </button>
      </>
    );
  return (
    <button {...edit} className="cell-text">
      <span className="visually-hidden">Edit {what}: </span>
      {children}
    </button>
  );
}

/** The name of the field says what it is about too: whoever comes back to it from another window hears no row before it. */
const named = (what: string) => what.charAt(0).toUpperCase() + what.slice(1);

interface TextCellProps {
  what: string;
  value: string;
  multiline?: boolean;
  placeholder?: string;
  testId: string;
  onSave(value: string): Promise<boolean>;
  /** Stands before the button that edits, in place of the text. */
  beside?(value: string): ReactNode;
  /** What to show while the field is empty; a dash without it. */
  empty?: ReactNode;
}

export function TextCell({ what, value, multiline, placeholder, testId, onSave, beside, empty }: TextCellProps) {
  // What was typed shows at once, until the model holds it or the save is refused.
  const { value: now, choose } = useChosen(value);
  const save = (typed: string) => {
    const saved = onSave(typed);
    choose(typed.trim(), saved);
    return saved;
  };
  return (
    <Cell
      what={what}
      beside={!!beside}
      testId={testId}
      field={<TextField label={named(what)} hideLabel value={now} multiline={multiline} enterSaves placeholder={placeholder} onCommit={save} testId={`${testId}-field`} />}
    >
      {beside ? beside(now) : now.trim() ? now : (empty ?? <Nothing />)}
    </Cell>
  );
}

interface TagsCellProps {
  what: string;
  value: string[];
  suggestions: string[];
  testId: string;
  onSave(value: string[]): Promise<boolean>;
}

/** The technologies of an element or a line. */
export function TagsCell({ what, value, suggestions, testId, onSave }: TagsCellProps) {
  const { value: now, choose } = useChosen(value);
  return (
    <Cell
      what={what}
      testId={testId}
      field={<TagInput technologies label={named(what)} hideLabel value={now} suggestions={suggestions} onChange={(v) => choose(v, onSave(v))} testId={`${testId}-field`} />}
    >
      {now.length ? <Technologies names={now} /> : <Nothing />}
    </Cell>
  );
}
