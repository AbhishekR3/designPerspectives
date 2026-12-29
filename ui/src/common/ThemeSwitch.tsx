import { THEME_CHOICES, chooseTheme, type ThemeChoice } from "./theme";
import { useThemeChoice } from "../hooks/useTheme";

const LABEL: Record<ThemeChoice, string> = { system: "Computer", light: "Light", dark: "Dark" };

/** Theme: Computer (as this computer is set), Light or Dark, kept in this browser (MOD-14). At the foot of the sidebar of a project and of the hub's rail. */
export function ThemeSwitch() {
  return (
    <label className="theme-switch small" title="Light or dark colours, kept in this browser. Computer: as this computer is set.">
      <span className="muted">Theme</span>
      <select value={useThemeChoice()} onChange={(e) => chooseTheme(e.target.value as ThemeChoice)} data-testid="theme-switch">
        {THEME_CHOICES.map((c) => (
          <option key={c} value={c}>
            {LABEL[c]}
          </option>
        ))}
      </select>
    </label>
  );
}
