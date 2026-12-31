/** Where “Show it” leads to for a text of an export that may be a secret (Wave 38b, PRO-18; ui/src/common/exportPlaces.ts): each property of dp has a row in the table, each part that a row names is marked in the page, and what no page shows is named by its file. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DP_PROPERTY_KEYS } from "../../src/core/modelEdits.js";
import type { ExportPlace, ExportPlaceKind } from "../../src/shared/types.js";
import { fileOf, PLACES, spotOf, TAG_ROW, wayTo, type ExportOpen, type PlacesHere } from "../../ui/src/common/exportPlaces.js";

type State = NonNullable<PlacesHere["state"]>;
/** As much of a version as the ways ask for. */
const STATE = {
  elements: [
    { id: "ann", kind: "person", tags: {}, codePaths: [] },
    { id: "shop", kind: "softwareSystem", tags: { Team: "Blue" }, codePaths: [] },
    { id: "web", kind: "container", tags: { Team: "Blue", Zone: "gone" }, codePaths: ["src/web"] },
    { id: "db", kind: "container", tags: {}, codePaths: [] },
  ],
  relationships: [{ id: "r1", sourceId: "web", destinationId: "db" }],
  diagrams: [{ key: "containers-shop" }],
  flows: [
    {
      key: "flow-buy",
      steps: [
        { order: "1", relationshipId: "r1" },
        { order: "2", relationshipId: "r1" },
        { order: "2", relationshipId: "r2" },
      ],
    },
  ],
  decisions: [{ id: "0001", file: "0001-keep-it.md" }],
  tagGroups: [
    { name: "Team", values: [{ name: "Blue" }] },
    { name: "Zone", values: [{ name: "Inside" }] },
  ],
  characteristics: [],
  costSettings: {},
  lenses: [{ id: "ops" }],
} as unknown as State;

const here = (o: Partial<PlacesHere> = {}): PlacesHere => ({ state: STATE, readOnly: false, can: () => true, ...o });
const at = (kind: ExportPlaceKind, id: string, way: (string | number)[] = [], line?: number): ExportPlace => ({ kind, id, path: way, ...(line === undefined ? {} : { line }) });
/** The way in one line: "element:web notes dp.notes line 3", or the file. */
function lead(place: ExportPlace, o: Partial<PlacesHere> = {}, telling = false): string | null {
  const way = wayTo(place, here(o), telling);
  if (!way) return null;
  if ("file" in way) return way.file;
  return [spotOf(way.go.open), ...way.go.part, ...(way.go.line === undefined ? [] : [`line ${way.go.line}`])].join(" ");
}
const MODEL = "architecture/workspace.json";
const SETTINGS = "architecture/designperspectives.json";

describe("the table", () => {
  /** The fields that Structurizr has, as `namedTexts` in exportReport.ts names them. */
  const PLAIN = ["name", "title", "description", "technology", "url", "tags", "location", "steps", "relationships"];
  /** Where a report can find a property: on these three. */
  const HOLDERS = { element: at("element", "web"), line: at("relationship", "r1"), diagram: at("diagram", "flow-buy") } as const;
  /** The properties that no page shows as they are, each with why. */
  const FILE_ONLY = {
    "dp.archType": "a word of a fixed list",
    "dp.catalog": "the ID of an entry of the catalog",
    "dp.contract.seen": "marks that only dP writes",
    "dp.flow": "always true",
    "dp.kind": "a word of a fixed list",
    "dp.level": "a word of a fixed list",
    // Of Structurizr: dp shows neither.
    tags: "",
    location: "",
    relationships: "",
  };

  it("has a row for every property of dP and every field of the model, and no other: a new one needs its row", () => {
    expect(Object.keys(PLACES).sort()).toEqual([...DP_PROPERTY_KEYS, ...PLAIN].sort());
    expect(DP_PROPERTY_KEYS).toContain(TAG_ROW);
  });

  it("leads each to a part of the page, but for the few that only the file has", () => {
    const nowhere = Object.entries(PLACES).filter(([, row]) => Object.keys(row).length === 0);
    expect(nowhere.map(([key]) => key).sort()).toEqual(Object.keys(FILE_ONLY).sort());
  });

  it("names only parts that the page marks: a mark that is taken away leaves the button without its place", () => {
    const marked = new Set<string>();
    const read = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) read(path.join(dir, e.name));
        else if (e.name.endsWith(".tsx")) {
          const text = fs.readFileSync(path.join(dir, e.name), "utf-8");
          for (const [, name] of text.matchAll(/\b(?:data-)?part="([^"]+)"/g)) marked.add(name!);
          for (const [, inner] of text.matchAll(/\b(?:data-part=\{|parts=\{\{)([^}]*)\}/g)) for (const [, name] of inner!.matchAll(/"([^"]+)"/g)) marked.add(name!);
        }
      }
    };
    read(path.resolve(import.meta.dirname, "../../ui/src"));
    let ways = 0;
    for (const [key, row] of Object.entries(PLACES))
      for (const [holder, place] of Object.entries(row))
        for (const readOnly of [false, true]) {
          const field = key === TAG_ROW ? "dp.tag.Team" : key;
          const rest = key === "steps" ? ["1", "r1", "description"] : key === "dp.stepData" ? ["1", "example"] : key === "dp.stages" ? ["s1", "name"] : [];
          const { id } = HOLDERS[holder as keyof typeof HOLDERS];
          const found = place({ id, key: field, rest, here: here({ readOnly }) });
          if (!found) continue;
          ways++;
          // The number of a step and the name of a tag group are in marks that are made for each.
          for (const part of found.part) if (!/^step:\d+$|^dp\.tag\./.test(part)) expect(marked, `${key} of ${holder}`).toContain(part);
        }
    expect(ways).toBeGreaterThan(80);
  });
});

describe("a text of the model", () => {
  it.each<[string, (string | number)[], string]>([
    ["a field of its own", ["dp.owner"], "element:web dp.owner"],
    ["a field in a section", ["dp.notes"], "element:web notes dp.notes"],
    ["a row of a list, in the field of it", ["dp.cost", 2, "item"], "element:web dp.cost 2 item"],
    ["a row, for what has no field in it", ["dp.cost", 2, "monthly"], "element:web dp.cost 2"],
    ["a cell of a table", ["dp.details", 0, "rows", 3, 1], "element:web dp.details 0 rows 3 1"],
    ["the head of a table", ["dp.details", 0, "columns", 1], "element:web dp.details 0 columns 1"],
    ["the list, when no row is known", ["dp.links"], "element:web dp.links"],
    ["the main link", ["url"], "element:web dp.links url"],
    ["the reason of an acknowledgement", ["dp.acks", "c4/unconnected:web-", "reason"], "findings c4/unconnected:web- reason"],
    ["the older name of the address", ["dp.ui.url"], "element:web running dp.run.url"],
    ["a tag", ["dp.tag.Team"], "element:web dp.tag.Team"],
    ["a tag whose value the group does not have", ["dp.tag.Zone"], MODEL],
    ["a tag of no group", ["dp.tag.Nobody"], MODEL],
    ["a property of another tool", ["theirs"], MODEL],
    ["one that is called like something every object has", ["constructor"], MODEL],
    ["its ID, which only the file has", [], MODEL],
  ])("of an element: %s", (_what, way, to) => {
    expect(lead(at("element", "web", way))).toBe(to);
  });

  it("a person and a system have no fields for what only the others have", () => {
    expect(lead(at("element", "ann", ["dp.cost", 0, "item"]))).toBe(MODEL);
    expect(lead(at("element", "ann", ["technology"]))).toBe(MODEL);
    expect(lead(at("element", "shop", ["technology"]))).toBe(MODEL);
    expect(lead(at("element", "shop", ["dp.cost", 0, "item"]))).toBe("element:shop dp.cost 0 item");
  });

  it.each<[string, (string | number)[], number | undefined, string]>([
    ["the line of a text", ["dp.notes"], 4, "line:r1 notes dp.notes line 4"],
    ["an endpoint, which has a line of its own in the field", ["dp.endpoints", 2, "path"], undefined, "line:r1 endpoints dp.endpoints line 3"],
    ["the example data", ["dp.example"], 2, "line:r1 sample dp.example line 2"],
    ["a condition", ["dp.condition", "value"], undefined, "line:r1 dp.condition value"],
    ["the file at the end that has code", ["dp.code.from"], undefined, "line:r1 ends dp.code.from"],
    ["the file at the end that has none", ["dp.code.to"], undefined, MODEL],
    ["a stage, on the diagram of the connector", ["dp.stages", "s1", "example"], undefined, "stage:r1:s1 sample example"],
    ["what a stage has no field for", ["dp.stages", "s1", "kind"], undefined, MODEL],
  ])("of a line: %s", (_what, way, line, to) => {
    expect(lead(at("relationship", "r1", way, line))).toBe(to);
  });

  it("of a flow: the step by its number and its relationship, because two that run side by side have one number", () => {
    expect(lead(at("diagram", "flow-buy", ["title"]))).toBe("flow:flow-buy title");
    expect(lead(at("diagram", "flow-buy", ["steps", "2", "r1", "description"]))).toBe("flow:flow-buy step:1 description");
    expect(lead(at("diagram", "flow-buy", ["steps", "2", "r2", "description"]))).toBe("flow:flow-buy step:2 description");
    expect(lead(at("diagram", "flow-buy", ["dp.stepData", "1", "example"]))).toBe("flow:flow-buy step:0 example");
    expect(lead(at("diagram", "flow-buy", ["steps", "9", "r1", "description"]))).toBe(MODEL);
    // Which step it is cannot be said: the flow alone.
    expect(lead(at("diagram", "flow-buy", ["steps", "2"]))).toBe("flow:flow-buy");
  });

  it("of a diagram: its title is dP's own, whatever the file has", () => {
    expect(lead(at("diagram", "containers-shop", ["title"]))).toBe(MODEL);
    expect(lead(at("diagram", "containers-shop", ["relationships", "r1", "description"]))).toBe(MODEL);
    expect(lead(at("diagram", "containers-shop", ["dp.stickies", "s1", "text"]))).toBe("sticky:s1");
    expect(lead(at("diagram", "containers-shop", ["dp.attachments", 1, "name"]))).toBe("diagram:containers-shop dp.attachments 1");
  });

  it("a section that a lens can hide is named, and so is the tag group", () => {
    const way = wayTo(at("element", "web", ["dp.cost", 0, "item"]), here());
    expect(way).toEqual({ go: { open: { to: "element", id: "web" }, part: ["dp.cost", "0", "item"], section: "cost" } });
    expect(wayTo(at("element", "web", ["dp.tag.Team"]), here())).toMatchObject({ go: { tagGroup: "Team" } });
  });
});

describe("the records and the settings", () => {
  it.each<[ExportPlace, string]>([
    [at("decision", "0001-keep-it.md", ["context"], 3), "decision:0001 context line 3"],
    [at("decision", "0001-keep-it.md", ["alternatives", 1, "text"]), "decision:0001 alternatives alternatives:1"],
    [at("decision", "0001-keep-it.md", ["attachments", 0, "name"]), "decision:0001 attachments 0"],
    [at("decision", "0001-keep-it.md", ["extraMeta", 0]), "architecture/decisions/0001-keep-it.md"],
    // What dp could not read of it stands in its file only.
    [at("decision", "0001-keep-it.md", ["raw"], 7), "architecture/decisions/0001-keep-it.md"],
    [at("decision", "0001-keep-it.md", ["error"]), "architecture/decisions/0001-keep-it.md"],
    // A list of impacts that is none stands where the impacts are.
    [at("decision", "0001-keep-it.md", ["impactsRaw"]), "decision:0001 impacts"],
    [at("decision", "0009-gone.md", ["context"]), "architecture/decisions/0009-gone.md"],
    [at("reference", "house-rules", ["why"]), "reference:house-rules why"],
    [at("reference", "house-rules", ["sources", 2, "url"]), "reference:house-rules sources:2"],
    [at("reference", "house-rules", ["rules", 0]), "architecture/reference/house-rules.md"],
    [at("comment", "c-1", ["text"]), "comment:c-1"],
    [at("comment", "c-1", ["replies", "r-1", "text"]), "comment:c-1 r-1"],
    [at("comment", "c-1", ["replies", "r-1", "attachments", 1, "name"]), "comment:c-1 r-1 1"],
    [at("checklist", "k-1", ["answer"]), "task:k-1"],
    [at("project", "", ["name"]), "project"],
    [at("project", "", ["description"]), MODEL],
    [at("project", "", ["dp.acks", "f-1", "reason"]), "findings f-1 reason"],
    [at("settings", "", ["tagGroups", 1, "description"]), "tag description"],
    [at("settings", "", ["tagGroups", 1, "values", 0, "name"]), "tag value:0"],
    [at("settings", "", ["tagGroups", 7, "name"]), SETTINGS],
    [at("settings", "", ["characteristics", 3, "measure"]), "chars 3 measure"],
    [at("settings", "", ["cost", "currency"]), "cost currency"],
    [at("settings", "", ["cost", "bands", 1, "name"]), "cost band:1"],
    [at("settings", "", ["lenses", "ops", "name"]), "lens name"],
    [at("settings", "", ["lenses", "gone", "name"]), SETTINGS],
    [at("settings", "", ["styles", "web", "icon"]), SETTINGS],
  ])("%j", (place, to) => {
    expect(lead(place)).toBe(to);
  });
});

describe("where the page has no way", () => {
  it("a version that nobody can change has no field for some, and for none of the settings", () => {
    const readOnly = { readOnly: true };
    expect(lead(at("element", "web", ["dp.notes"]), readOnly)).toBe("element:web notes dp.notes");
    expect(lead(at("element", "web", ["dp.run.url"]), readOnly)).toBe(MODEL);
    expect(lead(at("relationship", "r1", ["dp.condition", "value"]), readOnly)).toBe("line:r1 dp.condition");
    expect(lead(at("relationship", "r1", ["dp.example"]), readOnly)).toBe("line:r1 dp.example");
    expect(lead(at("relationship", "r1", ["dp.stages", "s1", "example"]), readOnly)).toBe("stage:r1:s1 example");
    expect(lead(at("project", "", ["name"]), readOnly)).toBe(MODEL);
    expect(lead(at("settings", "", ["tagGroups", 0, "name"]), readOnly)).toBe(SETTINGS);
  });

  it("what the page cannot open is named by its file; of a version that is not on screen nothing is asked", () => {
    const asked: ExportOpen[] = [];
    const can = (o: ExportOpen) => {
      asked.push(o);
      return false;
    };
    expect(lead(at("relationship", "r1", ["dp.notes"]), { can })).toBe(MODEL);
    expect(asked).toEqual([{ to: "line", id: "r1" }]);
    expect(lead(at("relationship", "gone", ["dp.notes"]), { can, state: null })).toBe("line:gone notes dp.notes");
    expect(lead(at("decision", "0009-gone.md", ["context"]), { can, state: null })).toBe("decision:0009 context");
    expect(asked).toHaveLength(1);
  });

  it("a text that dP made itself is in no file", () => {
    expect(wayTo(null, here())).toBeNull();
  });
});

describe("an ID that may be a secret itself", () => {
  const HIDDEN = "hidden-0123456789ab";

  it("that the page did not find has no way, and one inside the field ends the way there", () => {
    expect(lead(at("element", HIDDEN, ["dp.notes"]))).toBe(MODEL);
    expect(lead(at("element", "web", [HIDDEN]))).toBe(MODEL);
    expect(lead(at("comment", "c-1", ["replies", HIDDEN, "text"]))).toBe("comment:c-1");
    expect(lead(at("diagram", "flow-buy", ["steps", "2", HIDDEN, "description"]))).toBe("flow:flow-buy");
  });

  it("is not in the path of a file that is said: its folder is", () => {
    const FOLDERS: [ExportPlaceKind, string][] = [
      ["decision", "architecture/decisions/"],
      ["reference", "architecture/reference/"],
      ["comment", "architecture/comments/"],
      ["checklist", "architecture/checklist/"],
    ];
    for (const [kind, folder] of FOLDERS) {
      expect(fileOf(at(kind, "0001-hunter2.md"), true)).toBe(folder);
      expect(fileOf(at(kind, "0001-hunter2.md"), false)).toContain("0001-hunter2.md");
    }
    // The name of a decision's file in the list of decisions, which knows it by its number.
    expect(lead(at("decision", "0001"))).toBe("architecture/decisions/");
  });
});
