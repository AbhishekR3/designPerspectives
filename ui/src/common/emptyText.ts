/** Why the grid of the Data access page is empty, which has several reasons, and what to do about each. Pure. */

import type { AccessMatrix, AccessRow } from "../../../src/shared/dataAccess.js";

const ROWS: Record<AccessRow["kind"], string> = { person: "people", container: "containers" };

/** `full`: the matrix before the filters. `partial`: this person's role has a "Cannot see" list, so what is not here may be there for others. */
export function accessEmpty(tab: AccessRow["kind"], full: Pick<AccessMatrix, "rows" | "columns">, partial: boolean): { title: string; next: string } {
  const here = partial ? "that you can see" : "in this model";
  if (!full.columns.length) return { title: `No data ${here}`, next: "List the data of a database, topic or bucket under Details, then tick C, R, U or D on the lines that use it." };
  if (!full.rows.some((r) => r.kind === tab))
    return { title: `No ${ROWS[tab]} ${here}`, next: tab === "person" ? "Add a person on a landscape or context diagram." : "Add a container on the diagram of a system." };
  return { title: "No data matches the filters", next: "Clear a filter to see the rest." };
}
