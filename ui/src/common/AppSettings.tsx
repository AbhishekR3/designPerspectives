import { useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "../panels/formParts";
import { useThemeChoice } from "../hooks/useTheme";
import { Icon } from "./icons";
import { THEME_CHOICES, chooseTheme, type ThemeChoice } from "./theme";

const LABEL: Record<ThemeChoice, string> = { system: "Computer", light: "Light", dark: "Dark" };

/** "Settings": what a person sets for this browser. At the foot of the sidebar of a project and of an export, and in the list of pages of a hub (MOD-14). */
export function SettingsButton({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="settings-btn">
        <Icon name="gear" size={16} /> <span>Settings</span>
      </button>
      {open && createPortal(<AppSettings onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function AppSettings({ onClose }: { onClose(): void }) {
  const choice = useThemeChoice();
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
      <div className="modal-actions">
        <button onClick={onClose} data-testid="settings-close">
          Close
        </button>
      </div>
    </Modal>
  );
}
