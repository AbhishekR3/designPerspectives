/**
 * The colours a diagram has by itself, before any overlay: lines by connection kind, a pipeline's own hue
 * (a connection with stages, and the inside of it), and a quiet tint per kind of box. Nothing here is stored in
 * the model: a colour is worked out from the kind or the ID, and a colour set by hand (`Style.stroke`, `Style.fill`)
 * and an overlay both win over it.
 */
import { kindOfLine } from "../../src/shared/lineKinds.js";
import type { Diagram, DiagramEdge } from "../../src/shared/types.js";
import type { Colours } from "./colours.js";

export interface ConnectionLook {
  label: string;
  /** Besides the colour, a pattern, so kinds can be told apart without colour (SVG stroke-dasharray). */
  dash?: string;
}

/** The colours are `connection` in colours.ts: hues spread around the wheel, chosen to read on the cards of each theme and on each other. */
export const CONNECTION_LOOK: Record<string, ConnectionLook> = {
  "sync-api": { label: "Synchronous API" },
  "async-message": { label: "Message / event", dash: "9 5" },
  stream: { label: "Streaming", dash: "2 5" },
  "data-pipeline": { label: "Data pipeline" },
  batch: { label: "Batch job", dash: "12 5 3 5" },
  "db-connection": { label: "Database connection" },
  "file-transfer": { label: "File transfer", dash: "5 4" },
  "cloud-service": { label: "Cloud service call" },
  other: { label: "Other" },
};

/** The same text always gives the same number, so a pipeline keeps its colour when others are added or removed. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // A final mix, because the low bits of this hash hardly differ for IDs that look alike (and the palette is picked by them).
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export const pipelineColor = (relationshipId: string, c: Colours): string => c.pipelines[hash(relationshipId) % c.pipelines.length]!;

/** The kind each relationship's lines get (its own, or the one its technology names), by relationship ID. */
export function relationshipKinds(rels: { id: string; kind: string; technologies: string[] }[]): Map<string, string> {
  return new Map(rels.map((r) => [r.id, kindOfLine(r.kind, r.technologies)]));
}

export interface AutoLine {
  color: string;
  dash?: string;
  /** What the key lists this line under. */
  group: string;
}

/**
 * The colour a line has by itself: its own pipeline hue when it has stages, else the colour of its connection kind;
 * a derived line (a summary of lower-level ones) and a line of no kind stay grey. In the inside view of a connection
 * every line takes the connection's colour.
 */
export function autoLine(
  e: Pick<DiagramEdge, "id" | "kind" | "technologies" | "stageCount" | "derived" | "relationshipIds">,
  diagram: { level: Diagram["level"]; connector?: Diagram["connector"] },
  c: Colours,
  relKinds?: ReadonlyMap<string, string>,
): AutoLine | null {
  if (diagram.level === "connector" && diagram.connector) {
    const stages = e.relationshipIds[0] === diagram.connector.relationshipId;
    return stages
      ? {
          color: pipelineColor(diagram.connector.relationshipId, c),
          group: "pipeline",
        }
      : null;
  }
  if (e.derived) {
    // A summary line takes the colour of the relationships behind it when they all have the same kind; otherwise it stays grey.
    const kinds = new Set(e.relationshipIds.map((id) => relKinds?.get(id) ?? ""));
    const only = kinds.size === 1 ? ([...kinds][0] ?? "") : "";
    const look = CONNECTION_LOOK[only];
    return look ? { color: c.connection[only]!, group: only } : null;
  }
  if (e.stageCount > 0) return { color: pipelineColor(e.id, c), group: "pipeline" };
  const kind = kindOfLine(e.kind, e.technologies);
  const look = CONNECTION_LOOK[kind];
  return look ? { color: c.connection[kind]!, dash: look.dash, group: kind } : null;
}

/**
 * The pipeline colour of the stages of a connection's inside view, getting stronger along the pipeline so the
 * order can be seen: the first stage is the palest, the last the fullest.
 */
export function stageAccent(relationshipId: string, index: number, count: number, c: Colours): { color: string; strength: number } {
  return {
    color: pipelineColor(relationshipId, c),
    strength: count <= 1 ? 1 : 0.55 + (0.45 * index) / (count - 1),
  };
}
