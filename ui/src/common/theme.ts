import type { Theme } from "../colours";
import { storage, THEME_KEY } from "../preferences";

/**
 * The theme (MOD-14): dark or light. A person chooses one in this browser, or leaves it to the computer, which is how it starts. `data-theme` on the
 * root element says which one is on: tokens.css has a set of colours for each, and code asks `themeNow()` or, in a component, `useTheme()`. Only the
 * attribute is written, never a style: the page policy of a static export allows no style of its own.
 */
export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

const choiceOf = (stored: string | null): ThemeChoice => THEME_CHOICES.find((c) => c === stored) ?? "system";

let choice: ThemeChoice = "system";
let theme: Theme = "dark";
let computer: MediaQueryList | null = null;
const listeners = new Set<() => void>();

function apply(): void {
  theme = choice === "system" ? (computer?.matches ? "light" : "dark") : choice;
  document.documentElement.dataset.theme = theme;
  listeners.forEach((l) => l());
}

/** Before the first render, so that nothing is drawn in the other theme first. */
export function installTheme(): void {
  if (computer) return;
  computer = window.matchMedia("(prefers-color-scheme: light)");
  choice = choiceOf(storage.get(THEME_KEY));
  computer.addEventListener("change", apply);
  // Another tab of this browser chose one.
  window.addEventListener("storage", (e) => {
    if (e.key !== THEME_KEY && e.key !== null) return;
    choice = choiceOf(storage.get(THEME_KEY));
    apply();
  });
  apply();
}

export const themeNow = (): Theme => theme;
export const themeChoice = (): ThemeChoice => choice;

export function chooseTheme(next: ThemeChoice): void {
  choice = next;
  if (next === "system") storage.remove(THEME_KEY);
  else storage.set(THEME_KEY, next);
  apply();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
