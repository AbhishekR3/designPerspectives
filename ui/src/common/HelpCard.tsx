import { useEffect } from "react";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS } from "../../../src/shared/helpHints";

const mac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const MOD = mac ? "Cmd" : "Ctrl";

const withMod = (t: string) => t.replaceAll("{MOD}", MOD);

/** The help card: how to work on the canvas and the shortcut list. It scrolls when the window is short, and Escape closes it. */
export function HelpCard({ onClose }: { onClose(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[aria-modal="true"]')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="float help-card small" data-testid="help-card" role="region" aria-label="Help">
      <ul className="hints">
        {HELP_HINTS.map((h) => (
          <li key={h.id}>{withMod(h.text)}</li>
        ))}
      </ul>
      <h4>Keyboard</h4>
      <dl className="keys" data-testid="help-shortcuts">
        {SHORTCUT_HINTS.map(({ id, keys, text }) => (
          <div key={id} className="key-row">
            <dt>
              {withMod(keys)
                .split(", ")
                .map((x) => (
                  <kbd key={x}>{x}</kbd>
                ))}
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <h4>System testing</h4>
      <dl className="keys" data-testid="help-testing-shortcuts">
        {TESTING_SHORTCUT_HINTS.map(({ id, keys, text }) => (
          <div key={id} className="key-row">
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <p className="muted small">These keys work while the Test mode is on.</p>
    </div>
  );
}
