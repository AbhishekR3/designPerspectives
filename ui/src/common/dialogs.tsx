import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Modal } from "../panels/formParts";

/**
 * The app's own confirm and prompt dialogs, in place of the browser's window.confirm / window.prompt.
 * Call `confirmDialog` / `promptDialog` from anywhere (they return a promise); <DialogHost /> (rendered
 * once in App) shows them, one at a time, the rest wait in a queue.
 */

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  /** What the way back is called, when "Cancel" does not say it. */
  cancelLabel?: string;
  /** A destructive action: the confirm button is red. */
  danger?: boolean;
  /** What is confirmed, as lists with a heading each. */
  lists?: { title: string; items: string[] }[];
  /** For something to read first: the focus starts on Cancel, and Enter confirms on the confirm button only. */
  startOnCancel?: boolean;
  /** Asked before the question that is open, which comes back after it as it was. */
  first?: boolean;
}

export interface PromptOptions {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  /** Returns a message to show (and block confirming) when the trimmed value is not acceptable. */
  validate?(value: string): string | null;
}

/** What had the focus before the question came up for the first time: it can give way to another one and come back. */
type Opened = { id: number; opener?: Element | null };
type Request = (Opened & { kind: "confirm"; resolve(v: boolean): void } & ConfirmOptions) | (Opened & { kind: "prompt"; resolve(v: string | null): void; typed?: string } & PromptOptions);

let queue: Request[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const current = () => queue[0] ?? null;
/** A question of dp's own waits for its answer. */
export const questionOpen = (): boolean => queue.length > 0;

export function confirmDialog(o: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const asked: Request = { ...o, kind: "confirm", id: nextId++, resolve };
    queue = o.first ? [asked, ...queue] : [...queue, asked];
    emit();
  });
}

/** Resolves with the trimmed value, or null when cancelled. */
export function promptDialog(o: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    queue = [...queue, { ...o, kind: "prompt", id: nextId++, resolve }];
    emit();
  });
}

/** What is typed stays with its question, which can give way to one that comes first. */
const keepTyped = (r: Request, text: string): void => {
  if (r.kind === "prompt") r.typed = text;
};
const openerOf = (r: Request): Element | null => (r.opener === undefined ? (r.opener = document.activeElement) : r.opener);
/** Whether the question for a text that is open holds another text than the one it came with. */
export function promptTyped(): boolean {
  const open = current();
  return open?.kind === "prompt" && open.typed !== undefined && open.typed.trim() !== (open.initial ?? "").trim();
}

/** Close the question for a text that is open, as Cancel does: something else takes its place on the screen. */
export function cancelPrompt(): void {
  const open = current();
  if (open?.kind !== "prompt") return;
  queue = queue.filter((r) => r !== open);
  open.resolve(null);
  emit();
}

export function DialogHost() {
  const req = useSyncExternalStore(subscribe, current);
  return req ? <DialogView key={req.id} req={req} /> : null;
}

function DialogView({ req }: { req: Request }) {
  const [value, setValue] = useState(req.kind === "prompt" ? (req.typed ?? req.initial ?? "") : "");
  // Read while rendering, before the field takes the focus.
  const [opener] = useState(() => openerOf(req));
  const trimmed = value.trim();
  const problem = req.kind === "prompt" && trimmed ? (req.validate?.(trimmed) ?? null) : null;
  const canConfirm = req.kind === "confirm" || (!!trimmed && !problem);

  const finish = (confirmed: boolean) => {
    queue = queue.filter((r) => r !== req);
    if (req.kind === "confirm") req.resolve(confirmed);
    else req.resolve(confirmed ? trimmed : null);
    emit();
  };
  const confirm = () => canConfirm && finish(true);
  const startOnCancel = req.kind === "confirm" && !!req.startOnCancel;
  // The focus starts on a button, below the message: without this a screen reader says the title and the button only.
  const messageId = useId();
  const message = req.kind === "confirm" ? req.message : undefined;
  // The lists are part of what is asked (which folder, which projects), so they are read out with the message.
  const described = !!message || (req.kind === "confirm" && !!req.lists?.length);

  /** When the dialog came up, on the clock of the key events. */
  const [since] = useState(() => performance.now());

  // Enter confirms from anywhere in the dialog, except on a button (which then does its own thing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The key that opened the dialog is no answer to it: it can still be on its way up to the window, and it repeats while it is
      // held down, by then on the button that has the focus (Space presses that when it is let go).
      const early = e.repeat || e.timeStamp <= since;
      if (e.key === " " && early && (e.target as HTMLElement).closest("button")) return e.preventDefault();
      if (e.key !== "Enter") return;
      if (early) return e.preventDefault();
      if (startOnCancel || e.defaultPrevented || e.isComposing || (e.target as HTMLElement).closest("button, textarea")) return;
      e.preventDefault();
      confirm();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <Modal title={req.title} onClose={() => finish(false)} testId="dialog" describedBy={described ? messageId : undefined} opener={opener}>
      {described && (
        <div id={messageId}>
          {message && <p className="dialog-message">{message}</p>}
          {req.kind === "confirm" &&
            req.lists?.map((l) => (
              <section className="dialog-list" key={l.title}>
                <h3>{l.title}</h3>
                <ul>
                  {l.items.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
      {req.kind === "prompt" && (
        <label className="field">
          {req.label && <span>{req.label}</span>}
          <input
            type="text"
            autoFocus
            value={value}
            placeholder={req.placeholder}
            onChange={(e) => {
              keepTyped(req, e.target.value);
              setValue(e.target.value);
            }}
            onFocus={(e) => e.currentTarget.select()}
            aria-invalid={problem ? true : undefined}
            data-testid="dialog-input"
          />
        </label>
      )}
      {problem && (
        <div className="dialog-error" role="alert">
          {problem}
        </div>
      )}
      <div className="modal-actions">
        <button onClick={() => finish(false)} data-autofocus={startOnCancel ? "" : undefined} data-testid="dialog-cancel">
          {(req.kind === "confirm" && req.cancelLabel) || "Cancel"}
        </button>
        <button
          className={req.kind === "confirm" && req.danger ? "danger" : "primary"}
          onClick={confirm}
          disabled={!canConfirm}
          data-autofocus={req.kind === "confirm" && !startOnCancel ? "" : undefined}
          data-testid="dialog-confirm"
        >
          {req.confirmLabel ?? "OK"}
        </button>
      </div>
    </Modal>
  );
}

/** "Delete "X" and the N element(s) inside it?" (the wording shared by every way to delete an element). */
export function confirmDeleteElement(el: { name: string; childCount: number }, message: string): Promise<boolean> {
  return confirmDialog({
    title: `Delete "${el.name}"${el.childCount ? ` and the ${el.childCount} element(s) inside it` : ""}?`,
    message,
    confirmLabel: "Delete",
    danger: true,
  });
}

export const confirmDeleteRelationship = () => confirmDialog({ title: "Delete this relationship?", message: "Flow steps that use it are removed too.", confirmLabel: "Delete", danger: true });
