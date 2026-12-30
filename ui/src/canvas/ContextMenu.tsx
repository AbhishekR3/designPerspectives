import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../common/icons";

/** One row of a right-click menu: an action, a submenu, or a separator. */
export type MenuItem =
  /** With a `note`: words under the line that say something about the whole menu, not a row. */
  | { sep: true; note?: string }
  | {
      sep?: false;
      label: string;
      icon?: string;
      /** Shown on the right, e.g. "⌘D". */
      shortcut?: string;
      /** Shown on the right: how many are behind the row. */
      count?: number;
      disabled?: boolean;
      danger?: boolean;
      /** Shows a tick: the current value in a choice submenu. */
      checked?: boolean;
      /** The tick of `checked` is on or off by itself, not one choice of several: a screen reader hears a checkbox. */
      checkbox?: boolean;
      /** A setting that is on or off: the row changes it and the menu stays open. */
      toggle?: boolean;
      testId?: string;
      onSelect?: () => void;
      submenu?: MenuItem[];
    };

type Action = Exclude<MenuItem, { sep: true }>;
const isAction = (m: MenuItem): m is Action => !m.sep;
const usable = (m: MenuItem): m is Action => isAction(m) && !m.disabled;

/** Drop leading, trailing and doubled separators (left over when items are filtered out). */
export function tidy(items: (MenuItem | false | "" | null | undefined)[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const m of items) {
    if (!m) continue;
    if (m.sep && (out.length === 0 || out[out.length - 1].sep)) continue;
    out.push(m);
  }
  for (let last = out[out.length - 1]; last?.sep && !last.note; last = out[out.length - 1]) out.pop();
  return out;
}

/** The box of a setting in a menu, with a tick when it is on. The row says it to a screen reader (`aria-checked`). */
export const MenuCheck = ({ on }: { on: boolean }) => <span className="menu-check">{on && <Icon name="check" size={12} />}</span>;

const MARGIN = 8;
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** "Mod+D" → "⌘D" on a Mac, "Ctrl+D" elsewhere. */
export const keys = (s: string) => (isMac ? s.replace(/Mod\+/g, "⌘").replace(/Shift\+/g, "⇧") : s.replace(/Mod\+/g, "Ctrl+"));

/**
 * A right-click menu at a screen point, kept inside the window. Arrow keys move, Right/Enter open a
 * submenu, Left closes it, Enter runs an item, Escape closes and gives the focus back to what had it.
 * Clicking elsewhere, scrolling or resizing closes it. With `keyboard` the first row starts highlighted,
 * so Enter takes it.
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
  keyboard = false,
  label,
  above,
  back,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose(): void;
  keyboard?: boolean;
  /** The name of the menu. */
  label?: string;
  /** For a menu under a button: where its lower edge goes when there is no room below, so that it does not cover the button. */
  above?: number;
  /** What Escape gives the focus to, instead of what had it when the menu opened. */
  back?: HTMLElement;
}) {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".ctx-menu")) onClose();
    };
    const close = () => onClose();
    // Scrolling the menu itself (it can be taller than the window) must not close it.
    const wheel = (e: WheelEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".ctx-menu")) onClose();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("wheel", wheel, { passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);
  const anchor = useMemo(() => ({ left: x, right: x, top: y, above }), [x, y, above]);
  const before = useRef(back ?? document.activeElement);
  const leave = () => {
    onClose();
    // A line of the diagram is an SVG element. What is gone by now cannot take the focus: the diagram does.
    const to = before.current?.isConnected ? before.current : document.querySelector(".canvas");
    if (to instanceof HTMLElement || to instanceof SVGElement) to.focus({ preventScroll: true });
  };
  return <MenuList items={items} anchor={anchor} onDone={onClose} onLeave={leave} keyboard={keyboard} label={label} testId="context-menu" />;
}

interface Anchor {
  left: number;
  right: number;
  top: number;
  above?: number;
}

function MenuList({
  items,
  anchor,
  onDone,
  onLeave,
  onBack,
  keyboard = false,
  label,
  testId,
}: {
  items: MenuItem[];
  anchor: Anchor;
  onDone(): void;
  /** Closed with a key, without a choice. */
  onLeave(): void;
  /** Set for a submenu: go back to the parent menu. */
  onBack?: () => void;
  /** Opened from the keyboard: highlight the first row. */
  keyboard?: boolean;
  /** The name of a submenu: the row that opened it. */
  label?: string;
  testId?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [cur, setCur] = useState(keyboard ? items.findIndex(usable) : -1);
  /** The row was reached with a key: it gets a frame. */
  const [byKey, setByKey] = useState(keyboard);
  const nested = !!onBack;
  const [sub, setSub] = useState<{ index: number; anchor: Anchor; viaKey: boolean } | null>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);

  // Place the menu at the anchor; flip left/up when it would leave the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    let px = anchor.right;
    if (px + w > window.innerWidth - MARGIN) px = nested ? anchor.left - w : window.innerWidth - MARGIN - w;
    let py = anchor.top;
    if (py + h > window.innerHeight - MARGIN) py = anchor.above !== undefined && anchor.above - h >= MARGIN ? anchor.above - h : window.innerHeight - MARGIN - h;
    setPos({ x: Math.max(MARGIN, px), y: Math.max(MARGIN, py) });
  }, [anchor, nested]);
  // Take the keyboard once placed (a hidden element cannot be focused).
  const placed = pos !== null;
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);

  const openSub = (i: number, viaKey: boolean) => {
    const r = rows.current[i]?.getBoundingClientRect();
    if (r) setSub({ index: i, anchor: { left: r.left + 4, right: r.right - 4, top: r.top - 5 }, viaKey });
  };
  const run = (i: number, viaKey = false) => {
    const m = items[i];
    if (!m || !usable(m)) return;
    if (m.submenu) return openSub(i, viaKey);
    if (m.toggle === undefined) onDone();
    m.onSelect?.();
  };
  const step = (dir: 1 | -1) => {
    const n = items.length;
    setByKey(true);
    for (let k = 1; k <= n; k++) {
      const i = ((((cur < 0 ? (dir > 0 ? -1 : 0) : cur) + dir * k) % n) + n) % n;
      if (usable(items[i])) return setCur(i);
    }
  };

  const subItem = sub ? items[sub.index] : null;
  const noted = items.some((m) => m.sep && m.note);
  return (
    <>
      <div
        ref={ref}
        className="ctx-menu"
        role="menu"
        aria-label={label}
        aria-describedby={noted ? `${id}-note` : undefined}
        // The focus stays on the menu, so this names the row the arrows are on: a screen reader says it, and a tick that changes.
        aria-activedescendant={cur >= 0 ? `${id}-${cur}` : undefined}
        tabIndex={-1}
        data-testid={testId}
        style={{ left: pos?.x ?? anchor.right, top: pos?.y ?? anchor.top, visibility: pos ? "visible" : "hidden" }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          // Keep keys away from the canvas shortcuts (Delete, arrows, Escape) while the menu is open.
          e.stopPropagation();
          if (sub) return; // the submenu has focus
          if (e.key === "ArrowDown") step(1);
          else if (e.key === "ArrowUp") step(-1);
          else if (e.key === "Enter" || e.key === " ") {
            // Once for each press: a key held down would switch a setting to and fro.
            if (!e.repeat) run(cur, true);
          } else if (e.key === "ArrowRight" && cur >= 0 && isAction(items[cur]) && (items[cur] as Action).submenu) openSub(cur, true);
          else if (e.key === "ArrowLeft" && onBack) onBack();
          else if (e.key === "Escape") (onBack ?? onLeave)();
          else if (e.key === "Tab") onLeave();
          else return;
          e.preventDefault();
        }}
      >
        {items.map((m, i) =>
          m.sep ? (
            <Fragment key={`sep-${i}`}>
              <div className="ctx-sep" role="separator" />
              {m.note && (
                <div id={`${id}-note`} className="ctx-note">
                  {m.note}
                </div>
              )}
            </Fragment>
          ) : (
            <button
              key={`${m.label}-${i}`}
              id={`${id}-${i}`}
              ref={(b) => {
                rows.current[i] = b;
              }}
              role={m.toggle !== undefined ? "menuitemcheckbox" : m.checked === undefined ? "menuitem" : m.checkbox ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={m.toggle ?? m.checked}
              aria-haspopup={m.submenu ? "menu" : undefined}
              aria-expanded={m.submenu ? sub?.index === i : undefined}
              className={`ctx-item${i === cur ? (byKey ? " on key" : " on") : ""}${m.danger ? " danger" : ""}`}
              disabled={m.disabled}
              tabIndex={-1}
              data-testid={m.testId}
              onMouseEnter={() => {
                setCur(i);
                setByKey(false);
                if (m.submenu && !m.disabled) openSub(i, false);
                else if (sub) {
                  setSub(null);
                  ref.current?.focus();
                }
              }}
              // The menu keeps the keyboard: with it on the row, one press of Space would change a setting twice in some browsers.
              onMouseDown={m.toggle === undefined ? undefined : (e) => e.preventDefault()}
              onClick={() => run(i)}
            >
              <span className="ctx-icon">{m.toggle !== undefined ? <MenuCheck on={m.toggle} /> : m.checked ? <Icon name="check" size={14} /> : m.icon ? <Icon name={m.icon} size={14} /> : null}</span>
              <span className="ctx-label">{m.label}</span>
              {m.shortcut && <span className="ctx-key">{m.shortcut}</span>}
              {m.count !== undefined && <span className="ctx-key">{m.count}</span>}
              {m.submenu && <Icon name="chevron" size={12} className="ctx-more" />}
            </button>
          ),
        )}
      </div>
      {sub && subItem && isAction(subItem) && subItem.submenu && (
        <MenuList
          key={sub.index}
          items={subItem.submenu}
          anchor={sub.anchor}
          keyboard={sub.viaKey}
          label={subItem.label}
          onDone={onDone}
          onLeave={onLeave}
          onBack={() => {
            setSub(null);
            ref.current?.focus();
          }}
        />
      )}
    </>
  );
}
