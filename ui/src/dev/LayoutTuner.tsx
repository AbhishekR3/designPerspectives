// The developer-only layout tuning panel (Wave 32a). Loaded only by main.tsx under `npm run dev`; nothing else imports this folder.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { LAYOUT_LIMITS, LIMIT_INFO, layoutCssVars, type LayoutLimits, type LimitKey } from "../layoutLimits";
import { getLayoutLimits, setLayoutLimits, useLayoutLimits } from "../hooks/useLayoutLimits";
import { LEFT_KEY, LEFT_OPEN_KEY, PALETTE_KEY, RIGHT_KEY, RIGHT_OPEN_KEY, storage } from "../preferences";

const SAVE_KEY = "dp.dev.layoutLimits";
const HOST_ID = "dp-layout-tuner";
const PANEL_ID = "dp-layout-tuner-panel";
const FORGET_ID = "dp-layout-tuner-forget-note";
const TITLE_ID = "dp-layout-tuner-title";
const KEYS = Object.keys(LIMIT_INFO) as LimitKey[];

const validValue = (k: LimitKey, v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= LIMIT_INFO[k].min && v <= LIMIT_INFO[k].max;

function readSaved(): Partial<LayoutLimits> {
  const accepted: Partial<LayoutLimits> = {};
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return accepted;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return accepted;
    const obj = data as Record<string, unknown>;
    for (const k of Object.keys(LAYOUT_LIMITS) as LimitKey[]) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && validValue(k, obj[k])) accepted[k] = obj[k];
    }
  } catch {
    /* unreadable saved values: ignored */
  }
  return accepted;
}

function save(l: LayoutLimits): void {
  try {
    const changed: Partial<LayoutLimits> = {};
    for (const k of KEYS) if (l[k] !== LAYOUT_LIMITS[k]) changed[k] = l[k];
    if (Object.keys(changed).length === 0) window.localStorage.removeItem(SAVE_KEY);
    else window.localStorage.setItem(SAVE_KEY, JSON.stringify(changed));
  } catch {
    /* storage unavailable: the change applies for this page only */
  }
}

function copyText(l: LayoutLimits): string {
  const lines = ["export const LAYOUT_LIMITS: Readonly<LayoutLimits> = {", ...KEYS.map((k) => `  ${k}: ${l[k]},`), "};", ""];
  for (const [name, value] of Object.entries(layoutCssVars(l))) lines.push(`  ${name}: ${value};`);
  return lines.join("\n");
}

function warnings(l: LayoutLimits): string[] {
  const out: string[] = [];
  if (l.leftMin > l.leftMax) out.push("Sidebar minimum is above the sidebar maximum.");
  if (l.rightMin > l.rightMax) out.push("Right panel minimum is above the right panel maximum.");
  if (l.leftDefaultMin > l.leftDefaultMax) out.push("Sidebar default minimum is above its default maximum.");
  if (l.rightDefaultMin > l.rightDefaultMax) out.push("Right panel default minimum is above its default maximum.");
  if (l.canvasSmFrom >= l.canvasMdFrom) out.push("Canvas sm from is not below canvas md from.");
  if (l.canvasMdFrom >= l.canvasLgFrom) out.push("Canvas md from is not below canvas lg from.");
  if (l.middleFrom >= l.nearFrom) out.push("Diagram middle from is not below diagram near from.");
  return out;
}

const shown = (k: LimitKey, v: number): string => (LIMIT_INFO[k].unit === "px" ? `${v} px` : `${v} (${Math.round(v * 10000) / 100}%)`);

const box: CSSProperties = { position: "fixed", bottom: 8, zIndex: "calc(var(--z-tooltip) + 1)", fontSize: 12, color: "var(--text)" };
const buttonStyle: CSSProperties = {
  background: "var(--raise)",
  color: "var(--text)",
  border: "1px solid var(--line-strong)",
  borderRadius: "var(--radius)",
  minHeight: "var(--control-h)",
  padding: "0 10px",
  cursor: "pointer",
  font: "inherit",
};
const inputStyle: CSSProperties = { background: "var(--bg)", color: "var(--text)", border: "1px solid var(--line-strong)", borderRadius: "var(--radius)", font: "inherit" };

function Row({ k, value, onChange }: { k: LimitKey; value: number; onChange: (k: LimitKey, v: number) => void }) {
  const info = LIMIT_INFO[k];
  const [draft, setDraft] = useState<string | null>(null);
  const rangeId = `dp-lt-range-${k}`;
  const numId = `dp-lt-num-${k}`;
  const descId = `dp-lt-desc-${k}`;
  const today = LAYOUT_LIMITS[k];
  return (
    <div style={{ padding: "6px 0", borderTop: "1px solid var(--line)" }}>
      <label htmlFor={rangeId} style={{ display: "block", fontWeight: 600 }}>
        {info.label}
      </label>
      <div id={descId} style={{ color: "var(--muted)" }}>
        {info.meaning}
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 2 }}>
        <input
          id={rangeId}
          type="range"
          min={info.min}
          max={info.max}
          step={info.step}
          value={value}
          aria-describedby={descId}
          aria-valuetext={shown(k, value)}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(e) => onChange(k, e.currentTarget.valueAsNumber)}
        />
        <input
          id={numId}
          type="number"
          aria-label={`${info.label}, value`}
          aria-describedby={descId}
          min={info.min}
          max={info.max}
          step={info.step}
          value={draft ?? String(value)}
          style={{ ...inputStyle, width: 84 }}
          onChange={(e) => {
            const text = e.currentTarget.value;
            setDraft(text);
            const n = e.currentTarget.valueAsNumber;
            if (text !== "" && validValue(k, n)) onChange(k, n);
          }}
          onBlur={() => setDraft(null)}
        />
      </div>
      <div style={{ color: "var(--muted)" }}>
        Now: {shown(k, value)}
        {value !== today ? `; today: ${today}` : ""}
      </div>
    </div>
  );
}

function Tuner() {
  const limits = useLayoutLimits();
  const [open, setOpen] = useState(false);
  const [right, setRight] = useState(false);
  const [status, setStatus] = useState("");
  const [fallback, setFallback] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (open) headingRef.current?.focus();
    else setStatus("");
  }, [open]);

  const change = (k: LimitKey, v: number) => {
    const next = { ...getLayoutLimits(), [k]: v };
    setLayoutLimits(next);
    save(next);
  };

  const copy = async () => {
    const text = copyText(getLayoutLimits());
    setStatus("");
    try {
      await navigator.clipboard.writeText(text);
      setFallback(null);
      setStatus("Copied");
    } catch {
      setFallback(text);
      setStatus("Could not copy: the text is below");
    }
  };

  const side: CSSProperties = right ? { right: 8 } : { left: 8 };
  const warns = warnings(limits);

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          toggleRef.current?.focus();
        }
      }}
    >
      <div style={{ ...box, ...side, display: "flex", flexDirection: "column", alignItems: right ? "flex-end" : "flex-start", gap: 6, maxWidth: "calc(100vw - 16px)" }}>
        {open && (
          <div
            id={PANEL_ID}
            role="dialog"
            aria-labelledby={TITLE_ID}
            style={{
              order: 0,
              width: 360,
              maxWidth: "100%",
              maxHeight: "70vh",
              overflowY: "auto",
              boxSizing: "border-box",
              padding: 10,
              background: "var(--float)",
              border: "1px solid var(--line-strong)",
              borderRadius: "var(--radius)",
              boxShadow: "var(--shadow)",
            }}
          >
            <h2 id={TITLE_ID} ref={headingRef} tabIndex={-1} style={{ fontSize: 14, margin: "0 0 6px" }}>
              Layout limits (development only)
            </h2>
            <div role="status">
              {warns.length > 0 && (
                <ul
                  style={{ margin: "0 0 6px", padding: "6px 6px 6px 22px", background: "var(--warn-bg)", border: "1px solid var(--warn-line)", color: "var(--amber)", borderRadius: "var(--radius)" }}
                >
                  {warns.map((w) => (
                    <li key={w}>Warning: {w}</li>
                  ))}
                </ul>
              )}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
              <button
                type="button"
                style={buttonStyle}
                onClick={() => {
                  setLayoutLimits({ ...LAYOUT_LIMITS });
                  try {
                    window.localStorage.removeItem(SAVE_KEY);
                  } catch {
                    /* storage unavailable */
                  }
                }}
              >
                Reset all
              </button>
              <button type="button" style={buttonStyle} onClick={() => void copy()}>
                Copy values
              </button>
              <button type="button" style={buttonStyle} onClick={() => setRight((r) => !r)}>
                Move to the other side
              </button>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
              <button
                type="button"
                aria-describedby={FORGET_ID}
                style={{ ...buttonStyle, borderColor: "var(--danger)", flex: "none" }}
                onClick={() => {
                  for (const key of [LEFT_KEY, RIGHT_KEY, LEFT_OPEN_KEY, RIGHT_OPEN_KEY, PALETTE_KEY]) storage.remove(key);
                  location.reload();
                }}
              >
                Forget panel choices
              </button>
              <span id={FORGET_ID} style={{ color: "var(--muted)" }}>
                Clears the remembered panel widths, open or collapsed states and the palette choice, then reloads.
              </span>
            </div>
            <div aria-live="polite" style={{ minHeight: 16, color: "var(--muted)" }}>
              {status}
            </div>
            {fallback !== null && (
              <textarea
                readOnly
                aria-label="Values to copy"
                value={fallback}
                rows={10}
                style={{ ...inputStyle, width: "100%", boxSizing: "border-box", fontFamily: "var(--font-mono)", marginBottom: 6 }}
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
            {KEYS.map((k) => (
              <Row key={k} k={k} value={limits[k]} onChange={change} />
            ))}
          </div>
        )}
        <button ref={toggleRef} type="button" style={{ ...buttonStyle, order: 1 }} aria-expanded={open} aria-controls={open ? PANEL_ID : undefined} onClick={() => setOpen((o) => !o)}>
          Layout limits
        </button>
      </div>
    </div>
  );
}

export function mountLayoutTuner(): void {
  if (document.getElementById(HOST_ID)) return;
  const saved = readSaved();
  if (Object.keys(saved).length > 0) setLayoutLimits({ ...LAYOUT_LIMITS, ...saved });
  const host = document.createElement("div");
  host.id = HOST_ID;
  host.addEventListener("keydown", (event) => event.stopPropagation());
  document.body.appendChild(host);
  createRoot(host).render(<Tuner />);
}
