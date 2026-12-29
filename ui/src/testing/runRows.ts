// Which calls the run log draws (Wave 29): every paused one first, then the newest of the others. Pure.

import type { TestCall } from "../../../src/shared/types.js";

/** How many calls that are not paused are drawn at first, and how many more each press of the button draws. */
export const RUN_ROWS_STEP = 100;

/** `calls`: oldest first. The selected call is drawn also when it is older than those shown. `older`: how many are not drawn. */
export function runRows(calls: TestCall[], shown: number, selectedId: string | null): { rows: TestCall[]; older: number } {
  const paused: TestCall[] = [];
  const rest: TestCall[] = [];
  for (const c of calls) (c.state === "held-request" || c.state === "held-response" ? paused : rest).push(c);
  rest.reverse();
  const rows = rest.slice(0, shown);
  const selected = selectedId ? rest.findIndex((c) => c.id === selectedId) : -1;
  if (selected >= shown) rows.push(rest[selected]!);
  return { rows: [...paused, ...rows], older: rest.length - rows.length };
}
