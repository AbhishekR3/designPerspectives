import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent as ReactFocusEvent, type ReactNode } from "react";
import { Icon } from "./icons";
import { errorMessage } from "./errorText";

/**
 * One way to report results. An error stays until it is dismissed or replaced (there is one error slot);
 * a success disappears after a few seconds; a report that must not be missed stays until dismissed. `useModel` keeps its request errors in the same slot, so
 * there is a single visible mechanism: <Toasts /> (rendered once in App).
 */

/** A button offered with an error, such as "Try again". */
export interface ErrorAction {
  label: string;
  run(): void;
}

/** One line of the notification log (the bell): an error or a notice shown in this tab, newest first. Kept for the session, in memory only. */
export interface LogEntry {
  id: number;
  kind: "error" | "info";
  message: string;
  /** When it was shown (ms since the epoch). */
  at: number;
}

interface Snapshot {
  error: string | null;
  errorAction: ErrorAction | null;
  /** A report of what happened that stays until it is dismissed (one slot). */
  report: { message: string; action: ErrorAction | null } | null;
  /** A notice that is true until the page is loaded again. It stands in the place of the report, whenever no report is there. */
  standing: { message: string; action: ErrorAction | null } | null;
  successes: { id: number; message: string; kind: "success" | "info" }[];
  /** Errors and notices shown so far, newest first; a message gone from the screen can still be read here. */
  log: LogEntry[];
  /** How many log entries came in since the log was last opened. */
  unread: number;
}

const SUCCESS_MS = 3000;
const LOG_MAX = 50;
let snap: Snapshot = { error: null, errorAction: null, report: null, standing: null, successes: [], log: [], unread: 0 };
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const getSnapshot = () => snap;

/** While the session has ended (the sign-in page is shown) the failures of the calls that ended it are not reported. */
let suspended = false;

/** Add a line to the log. The same message as the newest line is not added again (a retry that fails the same way). */
function logged(kind: LogEntry["kind"], message: string): Pick<Snapshot, "log" | "unread"> {
  if (snap.log[0]?.kind === kind && snap.log[0].message === message) return { log: snap.log, unread: snap.unread };
  return { log: [{ id: nextId++, kind, message, at: Date.now() }, ...snap.log].slice(0, LOG_MAX), unread: snap.unread + 1 };
}

let reported = 0;
/** The button that copies a text which was not saved (`offerTyped`). */
let typedOffer: ErrorAction | null = null;
const setError = (message: string | null, action: ErrorAction | null = null) => {
  if (suspended && message !== null) return;
  if (message !== null) reported++;
  if (snap.error !== message || snap.errorAction !== action)
    set({ error: message, errorAction: message === null ? null : action, ...(message !== null && snap.error !== message ? logged("error", message) : {}) });
};

export const notify = {
  error: (message: string, action?: ErrorAction) => setError(message, action ?? null),
  /** Stop (true) or resume (false) reporting errors; stopping also clears the one shown. */
  suspend: (on: boolean) => {
    suspended = on;
    if (on) {
      setError(null);
      set({ report: null, standing: null });
    }
  },
  /** A notice of several lines that stays until it is dismissed or the next report takes its place; with a button when `action` is given. `passing`: it is about this moment only, and nobody has to read it later in the bell. */
  report: (message: string, action?: ErrorAction, o: { passing?: boolean } = {}) =>
    set({ report: { message, action: action ?? null }, ...(o.passing ? {} : logged("info", message.replaceAll("\n", " "))) }),
  /** A notice that stays true, such as another version of dp: a report covers it and does not take it away. */
  standing: (message: string, action: ErrorAction) => set({ standing: { message, action }, ...logged("info", message) }),
  /** The short messages on screen are no longer true ("Applied …", of an apply that is undone now). */
  clearShort: () => snap.successes.length > 0 && set({ successes: [] }),
  /** `only`: when it is this one. Another report may stand there by now. */
  clearReport: (only?: string) => snap.report && (only === undefined || snap.report.message === only) && set({ report: null }),
  /** `only`: when it is this one. Another error may stand there by now. */
  clearError: (only?: string) => (only === undefined || snap.error === only) && setError(null),
  /** Beside the error on screen, which says why a text was not saved: a button that copies the text. Another error has nothing to do with that text, and takes the button away. */
  offerTyped: (text: string) => {
    if (snap.error === null || (snap.errorAction && snap.errorAction !== typedOffer)) return;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text); // there is no clipboard over plain http to another computer
        if (typedOffer === offer) typedOffer = null; // the button stays, and the text is not lost any more
        notify.success("Copied what you typed");
      } catch {
        notify.report(`Copying is not allowed here. What you typed:\n${text}`);
      }
    };
    const offer: ErrorAction = { label: "Copy what you typed", run: () => void copy() };
    typedOffer = offer;
    set({ errorAction: offer });
  },
  /** That button, while it is on screen: for a second message about the same loss. */
  typedOffer: (): ErrorAction | null => (typedOffer && snap.errorAction === typedOffer ? typedOffer : null),
  success: (message: string) => toast(message, "success"),
  /** A short notice that is not an error: it disappears by itself, like a success. */
  info: (message: string) => toast(message, "info"),
  /** The log was opened: nothing in it is new any more. */
  markRead: () => snap.unread && set({ unread: 0 }),
  clearLog: () => set({ log: [], unread: 0 }),
  /** Somebody signed out, or the session ended: whoever signs in next in this tab reads nothing of it, a text that was not saved least of all. */
  forget: () => set({ error: null, errorAction: null, report: null, standing: null, successes: [], log: [], unread: 0 }),
};

/** The notification log and how many of its lines are new (for the bell). */
export function useNotificationLog(): { log: LogEntry[]; unread: number } {
  const { log, unread } = useSyncExternalStore(subscribe, getSnapshot);
  return { log, unread };
}

function toast(message: string, kind: "success" | "info") {
  const id = nextId++;
  // A notice is kept in the log (it is gone from the screen in seconds); a success is not: it only confirms what the person just did.
  set({ successes: [...snap.successes, { id, message, kind }], ...(kind === "info" ? logged("info", message) : {}) });
  window.setTimeout(() => set({ successes: snap.successes.filter((s) => s.id !== id) }), SUCCESS_MS);
}

export { errorMessage };

/** Await an action; on failure show the error and return undefined. */
export async function run<T>(action: () => Promise<T>, opts?: { success?: string }): Promise<T | undefined> {
  try {
    const value = await action();
    if (opts?.success) notify.success(opts.success);
    return value;
  } catch (e) {
    notify.error(errorMessage(e));
    return undefined;
  }
}

/**
 * How many errors were reported so far, also between two renders. What worked takes away an older error only while this has not
 * moved on: an error that came meanwhile is about something else, also when it says the same.
 */
export const errorsSoFar = (): number => reported;

/** The current error and a setter for it (null clears it; an optional action is offered as a button). */
export function useErrorSlot(): [string | null, (message: string | null, action?: ErrorAction | null) => void] {
  const { error } = useSyncExternalStore(subscribe, getSnapshot);
  return [error, setError];
}

/** Where the focus was before it came into a message: it goes back there when the message is dismissed, because its button is gone then. */
function useWayBack() {
  const from = useRef<HTMLElement | null>(null);
  return {
    onFocus: (e: ReactFocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) from.current = e.relatedTarget as HTMLElement | null;
    },
    goBack: () => {
      const back = from.current?.isConnected ? from.current : document.querySelector<HTMLElement>('[data-testid="canvas"]');
      if (back && !back.matches(":disabled")) back.focus();
    },
  };
}

/**
 * The report that stays. Its live region is always there, so that a screen reader says a report that comes into it. A report can
 * stand over a control for as long as it likes: when the focus moves to one that it hides, it goes to the bottom (or back up).
 */
function ReportToast({ report, aside, setAside, onDismiss }: { report: Snapshot["report"]; aside: boolean; setAside(set: (was: boolean) => boolean): void; onDismiss(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const { onFocus: noteFrom, goBack } = useWayBack();
  useEffect(() => {
    if (!report) return setAside(() => false);
    const onFocus = ({ target }: FocusEvent) => {
      const b = box.current?.getBoundingClientRect();
      if (!b || !(target instanceof Element) || target.closest(".toasts")) return;
      const t = target.getBoundingClientRect();
      if (t.top >= b.top && t.bottom <= b.bottom && t.left >= b.left && t.right <= b.right) setAside((was) => !was);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [report, setAside]);
  const dismiss = () => {
    onDismiss();
    goBack();
  };
  return (
    <div className="toast-live" role="status">
      {report && (
        <div ref={box} className="float toast info" onFocus={noteFrom} data-testid="toast-report" data-aside={aside || undefined}>
          <span className="toast-msg">{report.message}</span>
          {report.action && (
            <button className="small" onClick={() => report.action?.run()} data-testid="report-action">
              {report.action.label}
            </button>
          )}
          <button className="ghost icon" onClick={dismiss} aria-label="Dismiss" title="Dismiss">
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

/** The toast host: `children` (such as the read-only banner) are shown above the toasts. */
export function Toasts({ children }: { children?: ReactNode }) {
  const { error, errorAction, report, standing, successes } = useSyncExternalStore(subscribe, getSnapshot);
  const [aside, setAside] = useState(false);
  const { onFocus, goBack } = useWayBack();
  return (
    <div className="toasts" data-aside={aside || undefined}>
      {children}
      {successes.map((s) => (
        <div className={`float toast ${s.kind}`} role="status" key={s.id} data-testid={`toast-${s.kind}`}>
          <span className="toast-msg">{s.message}</span>
        </div>
      ))}
      <ReportToast report={report ?? standing} aside={aside} setAside={setAside} onDismiss={() => (report ? notify.clearReport() : set({ standing: null }))} />
      {error && (
        <div className="float toast error" role="alert" onFocus={onFocus} data-testid="error">
          <span className="toast-msg">{error}</span>
          {errorAction && (
            <button className="ghost" onClick={() => errorAction.run()} data-testid="error-action">
              {errorAction.label}
            </button>
          )}
          <button
            className="ghost icon"
            onClick={(e) => {
              notify.clearError();
              if (e.detail === 0) goBack(); // pressed with a key
            }}
            aria-label="Dismiss"
            title="Dismiss"
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
