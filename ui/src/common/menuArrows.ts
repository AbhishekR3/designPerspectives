import type { KeyboardEvent } from "react";

/**
 * The arrow keys of a small menu under a button, for the element that holds both: Down and Up go round its rows, Home and End go to the first and
 * the last one. While the menu is open the keys stay here, because the arrows would move the selected box of the diagram.
 */
export function menuArrows(e: KeyboardEvent<HTMLElement>): void {
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]:not(:disabled)')];
  if (!rows.length || e.altKey || e.ctrlKey || e.metaKey) return;
  const at = rows.findIndex((r) => r === document.activeElement);
  const to = { ArrowDown: (at + 1) % rows.length, ArrowUp: at > 0 ? at - 1 : rows.length - 1, Home: 0, End: rows.length - 1, ArrowLeft: at, ArrowRight: at }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  rows[to]?.focus();
}

/** The arrow keys of a card above the diagram scroll it. They stay in it: a selected box would move with them. */
export function keepArrows(e: KeyboardEvent): void {
  if (/^Arrow/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey) e.stopPropagation();
}
