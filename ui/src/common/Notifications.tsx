/** The bell: what needs a look now, and the errors and notices shown earlier in this tab. */

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import type { Notice } from "../types";
import { notify, useNotificationLog } from "./notify";
import { timeAgo } from "./comments";
import { useDismiss } from "./useDismiss";

/** Something that holds now (not a message that went by): a model that did not load cleanly, a draft behind the main model, decisions that wait. */
export interface StandingItem {
  id: string;
  tone: "warn" | "info";
  text: string;
  /** Where a click goes (the item is plain text without it). */
  onOpen?(): void;
}

/** What happened since the person looked (Wave 34): the notices of the project, and what the bell does with them. Not given on hub pages and in the export. */
export interface NoticesProp {
  items: Notice[];
  newCount: number;
  isNew(subject: string): boolean;
  onOpenNotice(n: Notice): void;
  onDismiss(n: Notice): void;
  onClear(): void;
  onPanelOpen(): void;
  onPanelClose(): void;
}

const NO_ITEMS: Notice[] = [];

export function NotificationBell({ standing = [], className = "ghost icon", notices }: { standing?: StandingItem[]; className?: string; notices?: NoticesProp }) {
  const { log, unread } = useNotificationLog();
  // Open: where the list goes. It is fixed to the window (placed from the button), so the bar it sits in does not clip it.
  const [place, setPlace] = useState<React.CSSProperties | null>(null);
  const open = place !== null;
  // What last had focus in the panel: a list that takes it away moves focus to the heading (below). Not kept between openings.
  const lastFocus = useRef<HTMLElement | null>(null);
  const close = () => {
    if (place !== null) notices?.onPanelClose();
    lastFocus.current = null;
    setPlace(null);
  };
  const btnRef = useRef<HTMLButtonElement>(null);
  const ref = useDismiss<HTMLSpanElement>(
    open,
    (why) => {
      close();
      // Escape: the focused row goes with the panel, so focus goes back to the bell button. A press outside leaves focus where the person put it.
      if (why === "escape") btnRef.current?.focus();
      // A message is below the list while it is open (layout.css): pressing it must not move it away before the click lands.
    },
    ".toast",
  );
  // After a dismiss the row is gone: focus goes to the next row, else the Clear button, else the heading; after Clear, to the heading. Never to the body.
  const panelRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const items = notices?.items ?? NO_ITEMS;
  useEffect(() => {
    const root = panelRef.current;
    if (!root) {
      focusNext.current = null;
      lastFocus.current = null;
      return;
    }
    const want = focusNext.current;
    if (want === null) {
      // The list changed under the person (a new list arrived, a row dismissed in another tab): only when the element they
      // had focused in the panel went with it does focus go to the heading rather than fall to the body. Focus that was
      // never in the panel stays where it is (Safari does not focus a clicked button, so the body has it after opening).
      const had = lastFocus.current;
      if (had && !had.isConnected && document.activeElement === document.body) root.querySelector<HTMLElement>("[data-notices-head]")?.focus();
      return;
    }
    focusNext.current = null;
    const row = Array.from(root.querySelectorAll<HTMLElement>("[data-notice-row]")).find((el) => el.dataset.noticeRow === want);
    (row ?? root.querySelector<HTMLElement>("[data-testid='notices-clear']") ?? root.querySelector<HTMLElement>("[data-notices-head]"))?.focus();
  }, [items]);
  const clearLog = () => {
    notify.clearLog();
    // The Clear button goes with the list: focus goes to the heading of that section.
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>("[data-log-head]")?.focus());
  };
  const dismiss = (n: Notice) => {
    const i = items.findIndex((x) => x.subject === n.subject);
    const next = items[i + 1];
    focusNext.current = next ? next.subject : "";
    notices?.onDismiss(n);
  };
  const total = unread + (notices?.newCount ?? 0);
  const warns = standing.filter((s) => s.tone === "warn").length;
  const title = total ? `Notifications: ${total} new` : warns ? `Notifications: ${warns} to look at` : "Notifications";
  return (
    <span className="export-wrap bell-wrap" ref={ref}>
      <button
        ref={btnRef}
        className={`${className} bell-btn${open ? " on" : ""}`}
        onClick={(e) => {
          if (open) return close();
          const r = e.currentTarget.getBoundingClientRect();
          setPlace({ position: "fixed", top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right), margin: 0 });
          // Opened: the new lines are seen. They stay in the list.
          notify.markRead();
          notices?.onPanelOpen();
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={title}
        title={title}
        data-testid="notifications"
      >
        <Icon name="bell" />
        {total > 0 ? (
          <span className="bell-count" data-testid="notifications-count">
            {total > 9 ? "9+" : total}
          </span>
        ) : warns > 0 ? (
          <span className="bell-dot" data-testid="notifications-dot" />
        ) : null}
      </button>
      {open && (
        <div
          className="pop-menu wide bell-panel"
          style={place}
          role="dialog"
          aria-label="Notifications"
          data-testid="notifications-panel"
          ref={panelRef}
          onFocus={(e) => (lastFocus.current = e.target)}
        >
          {notices && (
            <>
              <div className="bell-head">
                <span tabIndex={-1} data-notices-head>
                  Since you looked
                </span>
                {items.length > 0 && (
                  <button
                    className="link small"
                    onClick={() => {
                      focusNext.current = ""; // the rows and this button go
                      notices.onClear();
                    }}
                    aria-label="Clear the list since you looked"
                    data-testid="notices-clear"
                  >
                    Clear
                  </button>
                )}
              </div>
              {items.length === 0 ? (
                <p className="muted small bell-empty">Nothing new since you looked.</p>
              ) : (
                items.map((n) => (
                  <div key={n.subject} className="bell-row">
                    <button
                      className="bell-item info"
                      onClick={() => {
                        close();
                        notices.onOpenNotice(n);
                      }}
                      data-testid={`notice-${n.subject}`}
                      data-notice-row={n.subject}
                    >
                      <Icon name="dots" size={13} />
                      <span>
                        {notices.isNew(n.subject) && <span className="bell-new">New</span>}
                        {n.text}
                        {n.at && <span className="muted small bell-time"> · {timeAgo(n.at)}</span>}
                      </span>
                    </button>
                    <button className="ghost icon bell-dismiss" onClick={() => dismiss(n)} aria-label={`Dismiss: ${n.text}`} title="Dismiss" data-testid={`notice-dismiss-${n.subject}`}>
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))
              )}
            </>
          )}
          {standing.length > 0 && (
            <>
              <div className="bell-head">Now</div>
              {standing.map((s) =>
                s.onOpen ? (
                  <button
                    key={s.id}
                    className={`bell-item ${s.tone}`}
                    onClick={() => {
                      close();
                      s.onOpen!();
                    }}
                    data-testid={`notification-${s.id}`}
                  >
                    <Icon name={s.tone === "warn" ? "warning" : "dots"} size={13} />
                    <span>{s.text}</span>
                  </button>
                ) : (
                  <div key={s.id} className={`bell-item ${s.tone}`} data-testid={`notification-${s.id}`}>
                    <Icon name={s.tone === "warn" ? "warning" : "dots"} size={13} />
                    <span>{s.text}</span>
                  </div>
                ),
              )}
            </>
          )}
          <div className="bell-head">
            <span tabIndex={-1} data-log-head>
              Earlier in this tab
            </span>
            {log.length > 0 && (
              <button className="link small" onClick={clearLog} aria-label="Clear the list of earlier errors and notices" data-testid="notifications-clear">
                Clear
              </button>
            )}
          </div>
          {log.length === 0 ? (
            <p className="muted small bell-empty">{standing.length ? "No errors or notices so far." : "Nothing to show: no errors or notices so far."}</p>
          ) : (
            log.map((e) => (
              <div key={e.id} className={`bell-item ${e.kind === "error" ? "error" : "info"}`} data-testid="notification-log">
                <Icon name={e.kind === "error" ? "warning" : "dots"} size={13} />
                <span>
                  {e.message}
                  <span className="muted small bell-time"> · {timeAgo(new Date(e.at).toISOString())}</span>
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </span>
  );
}
