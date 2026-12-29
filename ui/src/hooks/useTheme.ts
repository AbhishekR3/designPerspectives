import { useSyncExternalStore } from "react";
import { COLOURS, type Colours, type Theme } from "../colours";
import { subscribeTheme, themeChoice, themeNow, type ThemeChoice } from "../common/theme";

/** The theme that is on. */
export const useTheme = (): Theme => useSyncExternalStore(subscribeTheme, themeNow);
/** What this person chose in this browser. */
export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribeTheme, themeChoice);
/** The colours of the theme that is on, for what is drawn with values: boxes, lines, dots. */
export const useColours = (): Colours => COLOURS[useTheme()];
