import type { AppearsIn, AppearsInLevel } from "../../../src/shared/appearsIn.js";
import type { Diagram } from "../../../src/shared/types.js";

/**
 * Where to show a relationship (a comment thread on a line, a cite of BMO): the open diagram when it draws it, else the first
 * diagram that does (`entries`, from "Appears in"), a line of its own before a derived line it is part of, then a level the lens shows
 * before one it hides. `own`: only a line of its own will do, since only the panel of such a line holds the relationship's
 * discussion. null: no diagram draws it so.
 */
export function lineToShow(
  id: string,
  open: Pick<Diagram, "key" | "edges"> | null,
  entries: readonly AppearsIn[],
  inLens: (level: AppearsInLevel) => boolean,
  own = false,
): { key: string; edgeId: string } | null {
  const here = open?.edges.find((e) => e.relationshipIds.includes(id) && !(own && (e.derived || e.ghost)));
  if (open && here) return { key: open.key, edgeId: here.id };
  let best: AppearsIn | null = null;
  const rank = (e: AppearsIn) => (e.line?.own ? 0 : 2) + (inLens(e.level) ? 0 : 1);
  for (const e of entries) if (e.line && (e.line.own || !own) && (!best || rank(e) < rank(best))) best = e;
  return best?.line ? { key: best.key, edgeId: best.line.edgeId } : null;
}
