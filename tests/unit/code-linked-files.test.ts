/** "Only files on a line to another element" (Wave 5b, ui/src/canvas/linkedFiles.ts): the files counted are the file boxes at an end of a line that is not an import; the others are the ones hidden. */

import { describe, expect, it } from "vitest";
import { linkedFiles } from "../../ui/src/canvas/linkedFiles.js";
import type { Diagram } from "../../src/shared/types.js";

const box = (id: string, kind: string) => ({ id, kind }) as Diagram["nodes"][number];
const line = (id: string, source: string, target: string) => ({ id, source, target }) as Diagram["edges"][number];

describe("linkedFiles", () => {
  const nodes = [box("file:a", "file"), box("file:b", "file"), box("file:c", "file"), box("db", "container")];

  it("keeps the files at either end of a line to another element; an import between files does not count", () => {
    const got = linkedFiles({ nodes, edges: [line("r1", "file:a", "db"), line("r2", "db", "file:b"), line("file:a->file:c", "file:a", "file:c")] });
    expect([got.files, got.linked, [...got.unlinked]]).toEqual([3, 2, ["file:c"]]);
  });

  it("hides no box that is not a file, and counts none linked when only imports exist", () => {
    const got = linkedFiles({ nodes, edges: [line("file:a->file:b", "file:a", "file:b")] });
    expect([got.files, got.linked, [...got.unlinked]]).toEqual([3, 0, ["file:a", "file:b", "file:c"]]);
  });
});
