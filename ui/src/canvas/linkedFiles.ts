/** Which file boxes of a code diagram are on a line to another element (Wave 5b, COD-05). Pure. */

import type { Diagram } from "../../../src/shared/types.js";

export interface LinkedFiles {
  /** File boxes on the diagram. */
  files: number;
  /** How many of them are at an end of a line that is not an import between files. */
  linked: number;
  /** The file boxes on no such line: what "Only files on a line to another element" hides. */
  unlinked: ReadonlySet<string>;
}

export function linkedFiles(diagram: Pick<Diagram, "nodes" | "edges">): LinkedFiles {
  const ends = new Set<string>();
  for (const e of diagram.edges) if (!e.id.startsWith("file:")) ends.add(e.source).add(e.target);
  const files = diagram.nodes.filter((n) => n.kind === "file");
  const unlinked = new Set(files.filter((n) => !ends.has(n.id)).map((n) => n.id));
  return { files: files.length, linked: files.length - unlinked.size, unlinked };
}
