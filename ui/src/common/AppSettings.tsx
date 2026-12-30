import { useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Modal } from "../panels/formParts";
import { leadsTo } from "../hooks/useArrival";
import { useThemeChoice } from "../hooks/useTheme";
import { Icon } from "./icons";
import type { SettingsLink } from "./settingsText";
import { THEME_CHOICES, chooseTheme, type ThemeChoice } from "./theme";

const LABEL: Record<ThemeChoice, string> = { system: "Computer", light: "Light", dark: "Dark" };

interface SettingsProps {
  /** The settings pages this person may use (`settingsLinks`); none in a static export. */
  links: readonly SettingsLink[];
  /** Go to one of them in the app's own way; false: its address is enough. */
  onGo?(link: SettingsLink): boolean;
}

/**
 * "Settings": the one way in to all settings (MOD-14). What a person sets for this browser, and the way to the pages with the rest. At the
 * foot of the sidebar of a project and of an export, and in the list of pages of a hub.
 */
export function SettingsButton({ className, ...pages }: { className: string } & SettingsProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="settings-btn">
        <Icon name="gear" size={16} /> <span>Settings</span>
      </button>
      {open && createPortal(<AppSettings {...pages} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function AppSettings({ links, onGo, onClose }: SettingsProps & { onClose(): void }) {
  const choice = useThemeChoice();
  const go = (e: React.MouseEvent, link: SettingsLink) => {
    // Into a new tab or window: the dialog stays.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    // Closed first, so that a question about unsaved text gives the focus back to what is still there.
    flushSync(onClose);
    if (onGo?.(link)) return;
    leadsTo(link.href);
    // The address is the one on screen already: nothing would hear of it.
    if (window.location.hash === link.href) window.dispatchEvent(new HashChangeEvent("hashchange"));
    else window.location.hash = link.href;
  };
  return (
    <Modal title="Settings" onClose={onClose} testId="settings">
      <fieldset className="theme-choice">
        <legend>Theme</legend>
        {THEME_CHOICES.map((c) => (
          <label className="check" key={c}>
            <input type="radio" name="dp-theme" checked={choice === c} onChange={() => chooseTheme(c)} data-autofocus={choice === c || undefined} data-testid={`theme-${c}`} />
            {LABEL[c]}
            {c === "system" && <span className="muted small">as this computer is set</span>}
          </label>
        ))}
      </fieldset>
      <p className="muted small">Kept in this browser. It changes nothing in the project, and nothing for anybody else.</p>
      {links.length > 0 && (
        <nav className="settings-pages" aria-labelledby="settings-pages">
          <h3 id="settings-pages">More settings</h3>
          <ul>
            {links.map((l) => (
              <li key={l.id}>
                <a href={l.href} onClick={(e) => go(e, l)} aria-describedby={`settings-about-${l.id}`} data-testid={`settings-${l.id}`}>
                  <Icon name={l.icon} />
                  <span>{l.label}</span>
                </a>
                <span className="muted small" id={`settings-about-${l.id}`}>
                  {l.about}
                </span>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="modal-actions">
        <button onClick={onClose} data-testid="settings-close">
          Close
        </button>
      </div>
    </Modal>
  );
}
