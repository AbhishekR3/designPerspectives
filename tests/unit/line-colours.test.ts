/** The colours a diagram has by itself (ui/src/lineColours.ts): lines by connection kind or technology, a pipeline's own hue, and summary lines. */
import { describe, expect, test } from "vitest";
import { COLOURS } from "../../ui/src/colours.js";
import { CONNECTION_LOOK, autoLine, pipelineColor, relationshipKinds, stageAccent } from "../../ui/src/lineColours.js";
import { CONNECTOR_KINDS } from "../../src/core/modelEdits.js";
import { kindOfLine, LINE_KINDS } from "../../src/shared/lineKinds.js";
import type { Diagram } from "../../src/shared/types.js";

const { dark, light } = COLOURS;
const landscape = {
  level: "container",
  connector: undefined,
} as unknown as Diagram;
const edge = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    kind: "",
    technologies: [],
    stageCount: 0,
    derived: false,
    relationshipIds: ["r1"],
    ...over,
  }) as never;

describe("the kinds of a line", () => {
  test("are the ones an edit takes, each with a colour", () => {
    expect([...LINE_KINDS]).toEqual(CONNECTOR_KINDS.map(([id]) => id));
    expect(Object.keys(CONNECTION_LOOK).sort()).toEqual([...LINE_KINDS].sort());
    for (const c of [dark, light]) expect(Object.keys(c.connection).sort(), c.theme).toEqual([...LINE_KINDS].sort());
  });
});

describe("kindOfLine", () => {
  test("a kind that is set wins over the technology", () => {
    expect(kindOfLine("batch", ["JSON/HTTPS"])).toBe("batch");
  });
  test("a technology that names a well-known one gives a kind", () => {
    expect(kindOfLine("", ["JSON/HTTPS"])).toBe("sync-api");
    expect(kindOfLine("", ["SQL/TCP"])).toBe("db-connection");
    expect(kindOfLine("", ["Redis protocol"])).toBe("db-connection");
    expect(kindOfLine("", ["SFTP", "Node.js"])).toBe("file-transfer");
  });
  test("a message queue is not taken for an API because of JSON", () => {
    expect(kindOfLine("", ["Kafka", "JSON"])).toBe("async-message");
    expect(kindOfLine("", ["MQ"])).toBe("async-message");
  });
  test("an unknown technology and no technology give no kind", () => {
    expect(kindOfLine("", ["Telephone"])).toBe("");
    expect(kindOfLine("", [])).toBe("");
    expect(kindOfLine("not-a-kind", [])).toBe("");
  });
});

describe("pipelineColor", () => {
  test("the same ID always has the same colour, from the palette", () => {
    expect(pipelineColor("a--b", dark)).toBe(pipelineColor("a--b", dark));
    expect(dark.pipelines).toContain(pipelineColor("a--b", dark));
  });
  test("a pipeline has the same place in the palette of both themes", () => {
    for (const id of ["a--b", "b--c", "c--d"]) expect(light.pipelines.indexOf(pipelineColor(id, light))).toBe(dark.pipelines.indexOf(pipelineColor(id, dark)));
  });
  test("different IDs do not all share one colour", () => {
    const colours = new Set(["a--b", "b--c", "c--d", "d--e", "e--f", "f--g"].map((id) => pipelineColor(id, dark)));
    expect(colours.size).toBeGreaterThan(2);
  });
});

describe("autoLine", () => {
  test("a line takes the colour of its kind, with a pattern for kinds that have one", () => {
    expect(autoLine(edge({ kind: "sync-api" }), landscape, dark)?.color).toBe(dark.connection["sync-api"]);
    expect(autoLine(edge({ kind: "stream" }), landscape, dark)?.dash).toBe(CONNECTION_LOOK.stream!.dash);
  });
  test("a line with stages has its own pipeline colour, whatever its kind", () => {
    expect(autoLine(edge({ kind: "data-pipeline", stageCount: 3 }), landscape, dark)).toMatchObject({ color: pipelineColor("r1", dark), group: "pipeline" });
  });
  test("a line with no kind and no known technology stays plain", () => {
    expect(autoLine(edge(), landscape, dark)).toBeNull();
  });
  test("a summary line takes a colour only when every relationship behind it has the same kind", () => {
    const kinds = relationshipKinds([
      { id: "a", kind: "", technologies: ["HTTPS"] },
      { id: "b", kind: "sync-api", technologies: [] },
      { id: "c", kind: "", technologies: ["Kafka"] },
    ]);
    const summary = (ids: string[]) => autoLine(edge({ derived: true, relationshipIds: ids }), landscape, dark, kinds);
    expect(summary(["a", "b"])?.color).toBe(dark.connection["sync-api"]);
    expect(summary(["a", "c"])).toBeNull();
    expect(summary(["zzz"])).toBeNull();
  });
  test("inside a connection every line of it has the connection's colour", () => {
    const inside = {
      level: "connector",
      connector: { relationshipId: "r9" },
    } as unknown as Diagram;
    expect(autoLine(edge({ relationshipIds: ["r9"] }), inside, dark)?.color).toBe(pipelineColor("r9", dark));
  });
});

describe("stageAccent", () => {
  test("stages get stronger along the pipeline, in the pipeline's colour", () => {
    const first = stageAccent("r9", 0, 4, dark);
    const last = stageAccent("r9", 3, 4, dark);
    expect(first.color).toBe(pipelineColor("r9", dark));
    expect(first.strength).toBeLessThan(last.strength);
    expect(last.strength).toBe(1);
    expect(stageAccent("r9", 0, 1, dark).strength).toBe(1);
  });
});
