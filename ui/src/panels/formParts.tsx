import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { isPickedFromList } from "./tagText";
import { TechnologyInput } from "./TechnologyInput";
import { notify } from "../common/notify";
import { TechTag } from "../common/TechLogo";

/**
 * For a button that starts a request: `busy` is true while it runs (show it with aria-busy, which draws a spinner and
 * ignores clicks), and a second call while it runs does nothing. The component may be gone when the request ends.
 */
export function useBusy(): [boolean, <T>(work: () => Promise<T>) => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const guard = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return [busy, guard];
}

/** True in the side panel when the model shown cannot be changed by this person (see `state.readOnly`). */
export const ReadOnlyContext = createContext(false);
export const useReadOnly = () => useContext(ReadOnlyContext);

/**
 * A group of editing controls. When the panel is read-only every control inside is disabled (so the fields show
 * their values and cannot be changed), and the controls that add or remove something (marked `edit-only`) are hidden.
 */
export function Fields({ loose = false, className = "", children }: { loose?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <fieldset className={`fields${loose ? " loose" : ""}${className ? ` ${className}` : ""}`} disabled={useReadOnly()}>
      {children}
    </fieldset>
  );
}

/** Text input that saves on blur or Enter (Escape reverts). */
export function TextField({
  label,
  hideLabel = false,
  value,
  onCommit,
  multiline = false,
  enterSaves = !multiline,
  rows = 3,
  placeholder,
  testId,
  autoFocus = false,
  maxLength,
  tools,
  onPasteFiles,
  check,
  hint,
  part,
}: {
  label: string;
  /** What the field is a text of, for a way that leads to it (`common/spot.ts`). */
  part?: string;
  /** The label is for a screen reader only (a column header names the field to the eye). */
  hideLabel?: boolean;
  value: string;
  /** What to write here, shown below the field while it is empty. It never stops a save. */
  hint?: string;
  /** Shown below the field, with a function that puts text at the cursor and focuses the field again (the attach button of a note). */
  tools?(insert: (text: string) => void): React.ReactNode;
  /** Files pasted into the field (images): return true when they are taken, and the paste is then not made as text. */
  onPasteFiles?(e: React.ClipboardEvent, insert: (text: string) => void): boolean;
  /** May return the save's promise (as `mutate` does): when it resolves to false the save was refused and the field shows the model's value again. */
  onCommit(v: string): unknown;
  multiline?: boolean;
  /** Enter saves a multiline field too, and Shift+Enter starts a new line (a cell of a table). */
  enterSaves?: boolean;
  rows?: number;
  placeholder?: string;
  testId?: string;
  /** The longest text the field takes, in characters. */
  maxLength?: number;
  /** Focus and select the field. A number focuses again each time it changes (F2 pressed a second time). */
  autoFocus?: boolean | number;
  /**
   * A check made before a save: returns the message to show, or null when the text may be saved. When it returns a message on
   * blur or Enter (and the text changed), `onCommit` is not called, the text stays as typed and the message shows under the
   * field (`role="alert"`, `aria-invalid`, `aria-describedby`). It goes away when the text is changed so the check passes, or
   * on Escape, which reverts the text. A field with no `check` saves as before.
   */
  check?(v: string): string | null;
}) {
  const [draft, setDraft] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const hintId = useId();
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  // Enter and Escape take the focus away themselves; the blur that follows must not save again (or save what Escape dropped).
  const handled = useRef(false);
  useEffect(() => {
    setDraft(value);
    setProblem(null);
  }, [value]);
  useEffect(() => {
    if (autoFocus) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [autoFocus]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const insert = (text: string) => {
    const el = ref.current;
    const cur = draftRef.current;
    const at = el ? el.selectionStart : cur.length;
    const end = el ? el.selectionEnd : cur.length;
    const next = `${cur.slice(0, at)}${text}${cur.slice(end)}`;
    draftRef.current = next;
    setDraft(next);
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };
  const commit = () => {
    if (draft === value) return;
    const message = check?.(draft) ?? null;
    if (message) {
      setProblem(message);
      return;
    }
    setProblem(null);
    const sent = draft;
    const result = onCommit(sent);
    if (result instanceof Promise)
      void result.then(
        (ok) => {
          // Refused by the server: the model kept its value, so the field shows it (unless something newer was typed).
          // What was typed can be copied from the message, also when the panel is gone with its part.
          if (ok !== false) return;
          setDraft((d) => (d === sent ? valueRef.current : d));
          if (sent.trim()) notify.offerTyped(sent);
        },
        () => undefined,
      );
  };
  const leave = (el: HTMLElement) => {
    handled.current = true;
    el.blur();
    handled.current = false;
  };
  const common = {
    ref,
    value: draft,
    placeholder,
    maxLength,
    "data-testid": testId,
    "data-part": part,
    // Read by the Ctrl/Cmd+S listener (common/saveShortcut.ts): the text differs from the saved value.
    "data-unsaved": draft !== value ? "true" : undefined,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem ? problemId : hint ? hintId : undefined,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      // The message stays until the text passes the check.
      if (problem && !check?.(e.target.value)) setProblem(null);
    },
    onBlur: () => {
      if (!handled.current) commit();
    },
    onPaste: onPasteFiles ? (e: React.ClipboardEvent) => onPasteFiles(e, insert) && e.preventDefault() : undefined,
    onKeyDown: (e: React.KeyboardEvent) => {
      // Enter and Escape are the input method's own while a character is being composed.
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Enter" && ((enterSaves && !(multiline && e.shiftKey)) || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        commit();
        leave(e.target as HTMLElement);
      } else if (e.key === "Escape") {
        setDraft(value);
        setProblem(null);
        leave(e.target as HTMLElement);
      }
    },
  };
  const field = (
    <>
      <label className="field">
        {label && <span className={hideLabel ? "visually-hidden" : undefined}>{label}</span>}
        {multiline ? <textarea rows={rows} {...common} /> : <input type="text" {...common} />}
      </label>
      {problem && (
        <div className="field-error" id={problemId} role="alert">
          {problem}
        </div>
      )}
      {hint && !problem && <FieldHint id={hintId} text={hint} />}
    </>
  );
  if (!tools) return field;
  return (
    <>
      {field}
      {tools(insert)}
    </>
  );
}

/** True while any modal dialog is open. The global keyboard shortcuts check this and do nothing. */
export const dialogOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null;

/** True while an open modal dialog keeps Undo and Redo off; one marked `data-allows-undo` (backtracking) does not. */
export const undoBlocked = (): boolean => document.querySelector('[aria-modal="true"]:not([data-allows-undo])') !== null;

/** True when the keyboard event is aimed at something the user types into (input, textarea, select, contenteditable, the code editor). */
export const isTyping = (target: EventTarget | null): boolean => target instanceof Element && target.closest("input, textarea, select, [contenteditable], .cm-editor") !== null;

/** A checkbox, a radio button or an input that is a button: it can have the focus, but nothing is typed into it (`isTyping` counts every input). */
export const plainInput = (target: EventTarget | null): boolean => target instanceof HTMLInputElement && ["checkbox", "radio", "button"].includes(target.type);

/** A field that saves what is typed by itself and holds nothing unsaved (it says so with `data-saved`): it has nothing of its own to undo. */
export const savedField = (target: EventTarget | null): boolean => target instanceof Element && target.matches('[data-saved="true"]');

/** True while the focus is in something the user types into: what is shown is then not loaded again when the window gets the focus. */
export const typingNow = (): boolean => isTyping(document.activeElement) && !plainInput(document.activeElement);

/** True while a new comment or a reply holds text that was not posted: no form with a Save button, so leaving it asks nothing, but it is not taken away either. */
export const unsentText = (): boolean => document.querySelector('[data-unsent="true"]') !== null;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Open dialogs, oldest first; only the last one reacts to Escape and Tab. */
const modalStack: object[] = [];

/** Told when a dialog has closed. The focus does not say it: the button that opened the dialog may be gone, and Safari sends no event then. */
const closeWatchers = new Set<() => void>();
export function watchDialogs(onClosed: () => void): () => void {
  closeWatchers.add(onClosed);
  return () => void closeWatchers.delete(onClosed);
}
/** For a screen that counts as a dialog and does not use `useModalBehavior`. */
export function useTellClosed(): void {
  useEffect(() => () => closeWatchers.forEach((w) => w()), []);
}

/**
 * The behaviour every modal dialog shares; attach the returned ref to the element that has role="dialog": focus
 * moves in on open (to the element marked data-autofocus or autoFocus, else the first control) and back to the
 * previous element on close, Tab stays inside, and Escape closes only the top dialog (the event stops there, so
 * it does not also clear the canvas selection). `from`: what gets the focus back, when that is not what had it as the dialog opened.
 */
export function useModalBehavior(onClose: () => void, from?: Element | null) {
  const box = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Read while rendering, before any child effect (such as an autoFocus) moves the focus.
  const [opener] = useState(() => from ?? document.activeElement);

  useEffect(() => {
    const token = {};
    modalStack.push(token);
    const root = box.current!;
    // Only what the Tab key reaches: the rows of a list box, say, are for the arrow keys.
    const controls = () => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
    if (!root.contains(document.activeElement)) {
      const all = controls();
      const target = root.querySelector<HTMLElement>("[data-autofocus]") ?? all.find((el) => !el.closest(".modal-head")) ?? all[0] ?? root;
      target.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === "Escape") {
        // It takes back a character that is being composed.
        if (e.isComposing) return;
        // A small form inside the dialog takes its own Escape (it cancels the form, and the dialog stays).
        if (e.target instanceof Element && root.contains(e.target.closest("[data-own-escape]"))) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        const all = controls();
        if (all.length === 0) {
          e.preventDefault();
          root.focus();
          return;
        }
        const first = all[0];
        const last = all[all.length - 1];
        const active = document.activeElement;
        if (!root.contains(active) || active === root) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      modalStack.splice(modalStack.indexOf(token), 1);
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus();
      closeWatchers.forEach((w) => w());
    };
  }, [opener]);
  return box;
}

/** A modal dialog: labelled for screen readers; see useModalBehavior for how it takes and gives back focus. */
export function Modal({
  title,
  onClose,
  guard,
  children,
  wide = false,
  testId,
  describedBy,
  spot,
  opener,
}: {
  title: string;
  /** As `from` of `useModalBehavior`. */
  opener?: Element | null;
  /** What a way leads to (`common/spot.ts`). */
  spot?: string;
  onClose(): void;
  /** Asked before the backdrop, × or Escape closes the dialog (`useUnsavedGuard`'s `confirmLeave`); false keeps it open. */
  guard?(): Promise<boolean>;
  children: React.ReactNode;
  wide?: boolean;
  testId?: string;
  /** The ID of the text to read out with the title, where the focus starts below it. */
  describedBy?: string;
}) {
  const titleId = useId();
  const close = () => {
    if (!guard) return onClose();
    void guard().then((ok) => ok && onClose());
  };
  const box = useModalBehavior(close, opener);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className={`modal${wide ? " wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        ref={box}
        data-spot={spot}
        data-testid={testId}
      >
        <div className="modal-head">
          <h2 id={titleId} data-testid={testId ? `${testId}-title` : undefined}>
            {title}
          </h2>
          <button className="icon" onClick={close} aria-label="Close" title="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const FieldHint = ({ id, text }: { id: string; text: string }) => (
  <p className="gap-hint muted small" id={id} data-testid="field-hint">
    {text}
  </p>
);

/** A list of short names as tags: pick a known one (type to filter) or add a new one. */
export function TagInput({
  label,
  hideLabel = false,
  value,
  suggestions,
  onChange,
  testId,
  placeholder = "Add a technology…",
  hint,
  part,
  technologies = false,
}: {
  label: string;
  /** As in `TextField`. */
  part?: string;
  /** As in `TextField`. */
  hideLabel?: boolean;
  value: string[];
  suggestions: string[];
  onChange(v: string[]): void;
  testId?: string;
  placeholder?: string;
  /** What to add here, shown below the field while there is nothing in it. */
  hint?: string;
  /** What stands here are technologies: each with its logo, in the tags and in the list of known ones. */
  technologies?: boolean;
}) {
  const [text, setText] = useState("");
  const hintId = useId();
  const listId = useRef(`tags-${Math.random().toString(36).slice(2)}`).current;
  const input = useRef<HTMLInputElement>(null);
  const known = useMemo(() => suggestions.filter((s) => !value.includes(s)), [suggestions, value]);
  const add = (t: string) => {
    const v = t.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setText("");
  };
  return (
    // A half-typed name is no value yet, so no form counts it as a change: `data-typing` keeps a page's Escape from closing over it.
    <div className="field" data-typing={!!text.trim() || undefined} data-part={part} data-testid={testId}>
      {!hideLabel && <span>{label}</span>}
      <div className="chips">
        {value.map((t) => (
          <span className="chip" key={t}>
            {technologies ? <TechTag name={t} /> : t}
            <button
              type="button"
              className="icon edit-only"
              aria-label={`Remove ${t}`}
              title={`Remove ${t}`}
              onClick={(e) => {
                onChange(value.filter((x) => x !== t));
                // Pressed with a key: the button goes with its tag, and the focus stays in the field.
                if (e.detail === 0) input.current?.focus();
              }}
            >
              ×
            </button>
          </span>
        ))}
        {technologies ? (
          <TechnologyInput
            input={input}
            label={label}
            text={text}
            onText={setText}
            known={suggestions}
            chosen={value}
            onAdd={add}
            onBackspace={() => value.length && onChange(value.slice(0, -1))}
            placeholder={value.length ? "Add…" : placeholder}
            describedBy={hint ? hintId : undefined}
            partFocus={!!part}
            testId={testId ? `${testId}-input` : undefined}
          />
        ) : (
          <>
            <input
              ref={input}
              className="chip-input edit-only"
              list={listId}
              value={text}
              placeholder={value.length ? "Add…" : placeholder}
              onChange={(e) => {
                const v = e.target.value;
                setText(v);
                // Picking a suggestion from the list adds it at once. Typing never does: "SQL Server" starts with "SQL".
                if (isPickedFromList((e.nativeEvent as InputEvent).inputType) && suggestions.includes(v) && !value.includes(v)) add(v);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  add(text);
                } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
              }}
              onBlur={() => add(text)}
              aria-label={label}
              aria-describedby={hint ? hintId : undefined}
              data-part-focus={part && true}
              data-testid={testId ? `${testId}-input` : undefined}
            />
            <datalist id={listId}>
              {known.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </>
        )}
      </div>
      {hint && <FieldHint id={hintId} text={hint} />}
    </div>
  );
}

/** A collapsible group in the object panel. */
export function Section({
  title,
  count,
  children,
  footer,
  defaultOpen = false,
  plain = false,
  testId,
  part,
}: {
  title: string;
  /** As in `TextField`: the way to a text in it opens it. */
  part?: string;
  count?: number;
  children: React.ReactNode;
  /** Shown below the controls, and usable also when the panel is read-only (a button that opens something). */ footer?: React.ReactNode;
  defaultOpen?: boolean;
  /** The content sees to a read-only panel itself: some of its buttons stay usable. */
  plain?: boolean;
  testId?: string;
}) {
  const [open, setOpen] = useState(defaultOpen || (count ?? 0) > 0);
  return (
    <section className="p-section" data-part={part} data-testid={testId}>
      <button className="p-section-head" onClick={() => setOpen(!open)} aria-expanded={open} data-unfold={part && true}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {title}
        {count ? <span className="count">{count}</span> : null}
      </button>
      {open && (
        <div className="p-section-body">
          {plain ? children : <Fields>{children}</Fields>}
          {footer}
        </div>
      )}
    </section>
  );
}
