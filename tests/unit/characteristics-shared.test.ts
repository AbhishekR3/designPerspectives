/** The rules and words of the characteristics table (Wave 9): the gap and its bands, the order of rows, expected impacts, comparisons, hints, vitality, and the table as CSV and Markdown, which never name who set stars. */

import { describe, expect, it } from "vitest";
import { nearestRating } from "../../ui/src/colourOverlays.js";
import {
  byGap,
  changeMark,
  changeWords,
  characteristicsCsv,
  characteristicsMarkdown,
  countingDay,
  CSV_COLUMNS,
  expectedChange,
  decisionsByFile,
  gapBand,
  gapOf,
  gapText,
  hintsFor,
  impactHalves,
  impactItem,
  listedName,
  medianAge,
  movedText,
  neededFor,
  noGapText,
  OTHER_DETAILS,
  ratingsChangeText,
  ratingText,
  readImpact,
  renamedImpacts,
  rowChange,
  setByText,
  signed,
  starsMoved,
  tableOrder,
  vitality,
  VITALITY_FIGURES,
  withoutPerson,
  type TableRow,
  type VitalityInput,
} from "../../src/shared/characteristics.js";
import type { CharacteristicDecision, CharacteristicDef, Rating } from "../../src/shared/types.js";

describe("the gap", () => {
  it("is needed minus current to two decimals, and nothing when a side is missing or not stars", () => {
    expect(gapOf(3, 5)).toBe(2);
    expect(gapOf(2.25, 4)).toBe(1.75);
    expect(gapOf(4.75, 4)).toBe(-0.75);
    expect(gapOf(3.1, 3.3)).toBe(0.2);
    expect(gapOf(undefined, 4)).toBeNull();
    expect(gapOf(3, undefined)).toBeNull();
    expect(gapOf(0, 4)).toBeNull();
    expect(gapOf("3", 4)).toBeNull();
    expect(gapOf(3, Number.NaN)).toBeNull();
  });

  it("is said in words that do not need the direction, and a missing gap says why", () => {
    expect([gapText(2), gapText(0), gapText(-0.5), gapText(null)]).toEqual(["2 short", "met", "0.5 over", ""]);
    expect(noGapText(3, undefined)).toBe("Nothing needed");
    expect(noGapText(undefined, undefined)).toBe("Nothing needed");
    expect(noGapText(undefined, 4)).toBe("Not rated");
    expect(noGapText(3, 4)).toBe("");
  });

  it("falls in a band whose edges belong to the lower band", () => {
    expect([-2, 0, 0.25, 1, 1.25, 2, 2.25, 4].map((g) => gapBand(g))).toEqual(["met", "met", "short-1", "short-1", "short-2", "short-2", "short-more", "short-more"]);
    expect(gapBand(null)).toBeNull();
  });

  it("colours a rating of 3.25 by its nearest whole star", () => {
    expect([nearestRating(3.25), nearestRating(3.5), nearestRating(3.75)]).toEqual([3, 4, 4]);
  });

  it("takes a part's own needed stars first, else its system's, marked as inherited", () => {
    const own: Rating[] = [
      { name: "A", target: 2 },
      { name: "B", rating: 3 },
    ];
    const system: Rating[] = [
      { name: "A", target: 5 },
      { name: "B", target: 4 },
    ];
    expect(neededFor("A", own, system)).toEqual({ target: 2, inherited: false });
    expect(neededFor("B", own, system)).toEqual({ target: 4, inherited: true });
    expect(neededFor("B", own, null)).toBeNull();
    expect(neededFor("C", own, system)).toBeNull();
  });
});

describe("the order of rows", () => {
  const defs: CharacteristicDef[] = [
    { name: "Extensibility", description: "", category: "quality" },
    { name: "Scalability", description: "" },
    { name: "Security", description: "" },
    { name: "Simplicity", description: "" },
  ];
  const names = (rows: { name: string }[]) => rows.map((r) => r.name);

  it("puts driving rows first, then the list's order, then unknown names, and the qualities last", () => {
    const rows = [{ name: "Unknown" }, { name: "Extensibility", driving: true }, { name: "Simplicity" }, { name: "Scalability" }, { name: "Security", driving: true }];
    expect(names(tableOrder(rows, defs))).toEqual(["Security", "Scalability", "Simplicity", "Unknown", "Extensibility"]);
  });

  it("keeps the given order for names the list does not have and leaves the input alone", () => {
    const rows = [{ name: "Zed" }, { name: "Alpha" }];
    expect(names(tableOrder(rows, defs))).toEqual(["Zed", "Alpha"]);
    expect(names(rows)).toEqual(["Zed", "Alpha"]);
  });

  it("orders the whole model by the biggest gap, then needed and not rated, then the rest, equal ones as given", () => {
    const row = (name: string, rating?: number, target?: number) => ({ name, rating, target, gap: gapOf(rating, target) });
    const rows = [row("nothing", 3), row("unrated", undefined, 4), row("small", 3, 4), row("met", 4, 4), row("big", 1, 5), row("small2", 2, 3), row("over", 5, 2), row("nothing2")];
    expect(names(byGap(rows))).toEqual(["big", "small", "small2", "met", "over", "unrated", "nothing", "nothing2"]);
  });
});

describe("expected impacts", () => {
  it("reads a name and a change in steps of 0.25 from -4 to 4, split at the last colon", () => {
    expect(readImpact("Scalability:+1")).toEqual({ name: "Scalability", change: 1 });
    expect(readImpact(" Simplicity : -0.5 ")).toEqual({ name: "Simplicity", change: -0.5 });
    expect(readImpact("Cost: of running:4")).toEqual({ name: "Cost: of running", change: 4 });
    expect(readImpact("Security:-4")).toEqual({ name: "Security", change: -4 });
    expect(readImpact("Security:\u22121.25")).toEqual({ name: "Security", change: -1.25 });
    expect(readImpact("Security:0.25")).toEqual({ name: "Security", change: 0.25 });
  });

  it.each(["Security:0", "Security:+0", "Security:5", "Security:-4.25", "Security:0.3", "Security", "Security 1", ":+1", "Security:", "Security:one", "Security:1e0", "Security:++1", ""])(
    "cannot read %j",
    (item) => expect(readImpact(item)).toBeNull(),
  );

  it("splits an item only when both halves are there", () => {
    expect(impactHalves("a:b:c")).toEqual({ name: "a:b", value: "c", at: 3 });
    expect(impactHalves("a")).toBeNull();
    expect(impactHalves("a: ")).toBeNull();
    expect(impactHalves(" :1")).toBeNull();
  });

  it("writes a change with its sign", () => {
    expect([signed(1), signed(-0.5), impactItem("A", 2)]).toEqual(["+1", "-0.5", "A:+2"]);
  });

  it("matches a name exactly first, else only one that differs by case", () => {
    expect(listedName(["Scalability", "Security"], "scalability")).toBe("Scalability");
    expect(listedName(["Speed", "speed"], "speed")).toBe("speed");
    expect(listedName(["Speed", "speed"], "SPEED")).toBeNull();
    expect(listedName(["Speed"], "Other")).toBeNull();
    expect(listedName([], "Speed")).toBeNull();
  });

  it("follows renames all at once, so two names can be swapped, and keeps the number as written", () => {
    const renames = new Map([
      ["Scalability", "Security"],
      ["Security", "Scalability"],
    ]);
    const items = ["scalability:+1.0", "Security:-2", "Other:+1", "unreadable"];
    expect(renamedImpacts(items, renames, ["Scalability", "Security", "Other"])).toEqual(["Security:+1.0", "Scalability:-2", "Other:+1", "unreadable"]);
    expect(items[0]).toBe("scalability:+1.0");
  });

  it("gives back the same array when nothing changed", () => {
    const items = ["Other:+1", "junk"];
    expect(renamedImpacts(items, new Map([["Scalability", "Speed"]]), ["Scalability", "Other"])).toBe(items);
    expect(renamedImpacts(items, new Map(), [])).toBe(items);
  });

  it("adds up only what decisions still to come expect for a row", () => {
    const decisions: CharacteristicDecision[] = [
      { id: "0001", file: "a.md", title: "A", status: "proposed", expected: true },
      { id: "0002", file: "b.md", title: "B", status: "accepted", expected: false },
      { id: "0003", file: "c.md", title: "C", status: "proposed", expected: true },
    ];
    const row = {
      decisions: [
        { id: "0001", file: "a.md", change: 1 },
        { id: "0002", file: "b.md", change: 2 },
        { id: "0003", file: "c.md", change: -0.25 },
      ],
    };
    expect(expectedChange(row, decisionsByFile(decisions))).toBe(0.75);
    expect(expectedChange({ decisions: [row.decisions[1]!] }, decisionsByFile(decisions))).toBeNull();
    expect(expectedChange({ decisions: [] }, decisionsByFile(decisions))).toBeNull();
  });
});

describe("comparing two versions", () => {
  it("marks a rise, a fall and any other change, and nothing when a row did not change", () => {
    expect(changeMark({ rating: 4, was: { rating: 3 } })).toBe("▲1");
    expect(changeMark({ rating: 2.5, was: { rating: 3 } })).toBe("▼0.5");
    expect(changeMark({ rating: 3, was: { rating: 3 } })).toBe("●");
    expect(changeMark({ rating: 3, was: null })).toBe("●");
    expect(changeMark({ was: { rating: 3 } })).toBe("●");
    expect(changeMark({ rating: 3, was: { target: 4 } })).toBe("●");
    expect(changeMark({ rating: 3 })).toBe("");
    expect(rowChange({ rating: 3 })).toBeNull();
    expect(starsMoved({ rating: 3.25, was: { rating: 3 } })).toBe(0.25);
    expect(starsMoved({ rating: 3, was: { rating: 3 } })).toBeNull();
    expect(starsMoved({ rating: 3, was: null })).toBeNull();
  });

  it("says what changed in words", () => {
    expect(changeWords({ rating: 4, was: { rating: 3 } })).toBe("current was 3");
    expect(changeWords({ rating: 4, target: 5, was: { rating: 4 } })).toBe("needed was none");
    expect(changeWords({ rating: 4, target: 5, driving: true, was: { rating: 4, target: 5 } })).toBe("was not driving");
    expect(changeWords({ was: { driving: true, note: "why" } })).toBe("was driving; the reason was another one");
    expect(changeWords({ note: "why", was: {} })).toBe("had no reason");
    expect(changeWords({ rating: 4, was: null })).toBe("new");
    expect(changeWords({ rating: 4 })).toBe("");
  });

  it("names the moved characteristics for one part and counts them for several", () => {
    const row = (part: string, name: string, rating: number, was: number) => ({ part, name, rating, was: { rating: was } });
    expect(movedText([row("a", "Scalability", 4, 3), row("a", "Simplicity", 2, 3), row("a", "Security", 3, 3)])).toBe("Scalability ▲1, Simplicity ▼1");
    expect(movedText([row("a", "Scalability", 4, 3), row("b", "Simplicity", 2, 3), row("b", "Security", 5, 3)])).toBe("2 ▲, 1 ▼ in 2 parts");
    expect(movedText([row("a", "Scalability", 4, 3), row("a", "Simplicity", 2, 2.5)], true)).toBe("Scalability up 1, Simplicity down 0.5");
    expect(movedText([row("a", "Scalability", 4, 3), row("b", "Simplicity", 2, 3), row("b", "Security", 5, 3)], true)).toBe("2 up, 1 down in 2 parts");
    expect(movedText([row("a", "Scalability", 3, 3), { part: "a", name: "Security", rating: 2, was: null }])).toBe("");
    expect(movedText([])).toBe("");
  });

  it("words ratings without who set them, only the rows that are not the same, and 'none' for an empty side", () => {
    expect(ratingText({ name: "Scalability", rating: 3, target: 4.5, driving: true, note: "Stateless" })).toBe('Scalability 3, needs 4.5, driving ("Stateless")');
    expect(ratingText({ name: "Security", target: 2 })).toBe("Security not rated, needs 2");
    const before = [
      { name: "A", rating: 1, by: "Alice", date: "2020-01-01" },
      { name: "B", rating: 2 },
    ];
    const after = [
      { name: "A", rating: 1, by: "Bob", date: "2024-01-01" },
      { name: "B", rating: 3 },
      { name: "C", target: 4 },
    ];
    expect(ratingsChangeText(before, after)).toEqual({ before: "B 2", after: "B 3; C not rated, needs 4" });
    // Rows that differ in nothing dp has a word for: a key of a newer dp.
    expect(ratingsChangeText([{ name: "A", rating: 1, xFuture: 1 }], [{ name: "A", rating: 1, xFuture: 2 }])).toEqual({ before: "", after: OTHER_DETAILS });
    expect(ratingText({ name: "A", rating: 1, note: "one\n- two\r\nthree\u2028four" })).toBe('A 1 ("one - two three four")');
    expect(ratingsChangeText([null, 5, {}, { name: 3 }], [{ name: "A", rating: 1 }])).toEqual({ before: "none", after: "A 1" });
  });

  it("takes who and when off rows without touching the originals, and says who set a row only when asked", () => {
    const rows: Rating[] = [{ name: "A", rating: 1, by: "Alice", date: "2020-01-01", note: "n" }];
    expect(withoutPerson(rows)).toEqual([{ name: "A", rating: 1, note: "n" }]);
    expect(rows[0]!.by).toBe("Alice");
    expect(setByText(rows[0]!)).toBe("Last changed by Alice on 2020-01-01");
    expect(setByText({ by: "Alice" })).toBe("Last changed by Alice");
    expect(setByText({ date: "2020-01-01" })).toBe("Who set it is not recorded");
    expect(setByText({})).toBe("Who set it is not recorded");
  });
});

describe("hints from the coupling figures", () => {
  const row = { ca: 2, ce: 3, instability: 0.6 };
  const figures = (name: string, r: typeof row | undefined = row, cycle = 3) => hintsFor(name, r, cycle).map((h) => h.figure);

  it("gives each listed characteristic its own figures, whatever the case of its name", () => {
    expect(figures("Modularity")).toEqual(["cycle", "instability"]);
    expect(figures("maintainability")).toEqual(["ca", "cycle"]);
    expect(figures("EVOLVABILITY")).toEqual(["ca"]);
    expect(figures("Extensibility")).toEqual(["ca"]);
    expect(figures("Deployability")).toEqual(["ce", "cycle"]);
    expect(figures("Testability")).toEqual(["ce"]);
  });

  it("says each figure in words", () => {
    expect(hintsFor("Maintainability", row, 3).map((h) => h.text)).toEqual(["2 depend on it", "in a cycle of 3"]);
    expect(hintsFor("Maintainability", { ...row, ca: 1 }, 1).map((h) => h.text)).toEqual(["1 depends on it", "has a line to itself"]);
    expect(hintsFor("Testability", row, 0).map((h) => h.text)).toEqual(["depends on 3"]);
    expect(hintsFor("Modularity", row, 0)).toEqual([{ figure: "instability", text: expect.stringMatching(/^instability 0\.6/) }]);
  });

  it("has none for another characteristic, an unmeasured part or a part with no line", () => {
    for (const name of ["Scalability", "Security", "Performance", "Simplicity", "Modularity of data", ""]) expect(figures(name), name).toEqual([]);
    expect(hintsFor("Modularity", undefined, 3)).toEqual([]);
    for (const name of ["Modularity", "Maintainability", "Evolvability", "Testability", "Deployability"]) expect(hintsFor(name, { ca: 0, ce: 0, instability: null }, 0), name).toEqual([]);
  });

  it("has none for a characteristic whose name a JavaScript object also has", () => {
    for (const name of ["Constructor", "__proto__", "hasOwnProperty", "valueOf"]) expect(hintsFor(name, row, 3), name).toEqual([]);
  });
});

describe("vitality", () => {
  const input = (over: Partial<VitalityInput> = {}): VitalityInput => ({
    parts: { of: 4, rated: 1 },
    ratingDays: ["2026-01-01", "2026-01-09", "2026-01-05"],
    decisions: { days: ["2026-01-01", "2026-01-07"], needLook: 2 },
    findings: { open: 5, partly: false },
    today: "2026-01-11",
    ...over,
  });
  const by = (over: Partial<VitalityInput> = {}) => Object.fromEntries(vitality(input(over)).map((f) => [f.id, f]));

  it("is always the five figures in the same order, each with how it is calculated, and no single score", () => {
    const figures = vitality(input());
    expect(figures.map((f) => f.id)).toEqual([...VITALITY_FIGURES]);
    expect(figures).toHaveLength(5);
    for (const f of figures) {
      expect(f.how.length, f.id).toBeGreaterThan(20);
      expect(f.label.length, f.id).toBeGreaterThan(3);
      expect(Object.keys(f).sort()).toEqual(["counted", "how", "id", "label", "note", "value"]);
    }
    expect(by().rated!.how).toContain("÷");
    expect(by().rated!.how).toContain("External systems are left out");
    expect(by()["rating-age"]!.how).toMatch(/middle one of the days/);
    expect(by()["decision-age"]!.how).toMatch(/proposed or accepted/);
    expect(by().findings!.how).toMatch(/Findings button/);
    expect(by()["need-look"]!.how).toMatch(/proposed/);
  });

  it("works out each figure from its inputs", () => {
    const f = by();
    expect([f.rated!.value, f["rating-age"]!.value, f["decision-age"]!.value, f.findings!.value, f["need-look"]!.value]).toEqual(["1 of 4 (25%)", "6 days", "4 days", "5", "2"]);
    expect(Object.values(f).every((x) => x.counted && x.note === "")).toBe(true);
    expect(by({ findings: { open: 0, partly: true } }).findings).toMatchObject({ value: "0", counted: true, note: "some checks could not look" });
    expect(by({ ratingDays: ["2026-01-10", "", ""] })["rating-age"]).toMatchObject({ value: "1 day", note: "2 more without a day" });
  });

  it("takes the lower middle age of an even number of days, and counts a day after today as today", () => {
    expect(medianAge(["2026-01-01", "2026-01-03", "2026-01-07", "2026-01-09"], "2026-01-11")).toBe(4);
    expect(medianAge(["2026-01-01", "2026-01-03", "2026-01-07"], "2026-01-11")).toBe(8);
    expect(medianAge(["2027-05-01"], "2026-01-11")).toBe(0);
    expect(medianAge(["", "soon"], "2026-01-11")).toBeNull();
    expect(medianAge([], "2026-01-11")).toBeNull();
    expect(medianAge(["2024-02-28", "2024-03-01"], "2024-03-01")).toBe(0);
  });

  it("says 'not counted' with the reason, never 0, where it cannot look", () => {
    const f = by({ parts: { of: 0, rated: 0 }, ratingDays: [], decisions: { notCounted: "decisions cannot be read" }, findings: { notCounted: "findings cannot be read" } });
    for (const x of Object.values(f)) {
      expect(x.counted, x.id).toBe(false);
      expect(x.value, x.id).toMatch(/^not counted: /);
      expect(x.value, x.id).not.toContain(" 0");
    }
    expect(f.rated!.value).toContain("no software system or container");
    expect(f["rating-age"]!.value).toContain("nothing is rated");
    expect(f.findings!.value).toContain("findings cannot be read");
    expect(f["decision-age"]!.value).toContain("decisions cannot be read");
    expect(f["need-look"]!.value).toContain("decisions cannot be read");
    expect(by({ ratingDays: ["", ""] })["rating-age"]!.value).toContain("no rating has a day yet");
    expect(by({ decisions: { days: [], needLook: 0 } })["decision-age"]!.value).toContain("no proposed or accepted decision");
  });

  it.each([null, "0000-01-01"])("counts no age in an export without a date (today %j)", (today) => {
    const f = by({ today });
    for (const id of ["rating-age", "decision-age"] as const) expect(f[id]).toMatchObject({ value: "not counted: this export has no date", counted: false });
    expect(f["need-look"]).toMatchObject({ value: "2", counted: true, note: expect.stringContaining("this export has no date") });
    expect(f.rated!.counted).toBe(true);
  });

  it("counts from a real day only", () => {
    expect(countingDay("2026-01-01")).toBe("2026-01-01");
    for (const d of ["0000-01-01", "1970-00", "soon", "", null, undefined]) expect(countingDay(d), String(d)).toBeNull();
  });
});

describe("the table as a file", () => {
  const BY = "Zeta Plantedrater";
  const DAY = "2019-03-07";
  const decisions: CharacteristicDecision[] = [{ id: "0007", file: "0007-a.md", title: "Use a queue", status: "proposed", expected: true }];
  const row = (over: Partial<TableRow> = {}): TableRow => ({
    part: { id: "api", name: "API" },
    name: "Scalability",
    rating: 4,
    target: 3,
    gap: -1,
    driving: true,
    note: "Stateless",
    by: BY,
    date: DAY,
    decisions: [{ id: "0007", file: "0007-a.md", change: -0.5 }],
    ...over,
  });
  const lines = (csv: string) => csv.split("\r\n").filter(Boolean);

  it("has exactly these columns", () => {
    const header = "Element ID,Element,Characteristic,Needed,Needed from,Current,Gap,Driving,Why,Expected change,Decisions";
    expect(lines(characteristicsCsv([], []))).toEqual([header]);
    expect(CSV_COLUMNS.join(",")).toBe(header);
  });

  it("writes gaps and expected changes as number cells, negative ones without an apostrophe", () => {
    const [, line] = lines(characteristicsCsv([row()], decisions));
    expect(line).toBe('api,API,Scalability,3,,4,-1,yes,Stateless,-0.5,"0007 -0.5 (Use a queue, proposed)"');
  });

  it("leaves empty cells where there is nothing, and names the system a needed value comes from", () => {
    const [, line] = lines(characteristicsCsv([row({ rating: undefined, gap: null, driving: undefined, note: undefined, targetFrom: "bank", decisions: [] })], []));
    expect(line).toBe("api,API,Scalability,3,bank,,,,,,");
  });

  it("guards names and reasons that would run as a formula", () => {
    const [, line] = lines(characteristicsCsv([row({ part: { id: "=id", name: "+API" }, name: "-Speed", note: "@now", decisions: [] })], []));
    expect(line).toBe("'=id,'+API,'-Speed,3,,4,-1,yes,'@now,,");
    expect(lines(characteristicsCsv([row({ note: "=1+1", decisions: [] })], []))[1]).toContain(",'=1+1,");
  });

  it("adds what was there before in a comparison, the current values for a row that did not change", () => {
    const rows = [row({ was: { target: 2, rating: 1 } }), row({ name: "Security", was: undefined }), row({ name: "New", was: null })];
    const out = lines(characteristicsCsv(rows, decisions, { compared: true }));
    expect(out[0]).toMatch(/,Decisions,Needed before,Current before$/);
    expect(out[1]).toMatch(/,2,1$/);
    expect(out[2]).toMatch(/,3,4$/);
    expect(out[3]).toMatch(/,,$/);
  });

  it("starts with a byte order mark only when asked", () => {
    expect(characteristicsCsv([], [], { bom: true }).startsWith("\uFEFF")).toBe(true);
    expect(characteristicsCsv([], []).startsWith("Element ID")).toBe(true);
  });

  it("keeps pipes, line breaks and backslashes inside their Markdown cells", () => {
    const md = characteristicsMarkdown([row({ part: { id: "p", name: "A|B" }, name: "C\\D", note: "one\ntwo\r\nthree\u2028four <b>", decisions: [] })], [], { title: "T|x\ny" });
    const table = md.split("\n").filter((l) => l.startsWith("|"));
    expect(table).toHaveLength(3);
    expect(table[2]).toBe("| A\\|B | C\\\\D (driving) | 3 | 4 | 1 over | one two three four &lt;b> |  |");
    expect(md.split("\n")[0]).toBe("# T\\|x y");
  });

  it("has the columns of the page, marks a comparison and says when nothing is rated", () => {
    const md = characteristicsMarkdown([row({ rating: undefined, gap: null, targetFrom: "bank", was: null })], decisions, { title: "T", compared: "main" });
    expect(md).toContain("Compared with main.");
    expect(md).toContain("| Part | Characteristic | Needed | Current | Gap | Why | Decisions | Change |");
    expect(md).toContain("| 3 (from the system) | not rated |");
    expect(md).toContain("0007 -0.5 (Use a queue, proposed)");
    expect(md).toContain("| ● new |");
    expect(characteristicsMarkdown([], [], { title: "T" })).toContain("Nothing is rated here.");
  });

  it("never names who set stars, or the day, in CSV or Markdown, with or without a comparison", () => {
    const rows = [row({ was: { rating: 1 } }), row({ name: "Security", targetFrom: "bank" })];
    const all = [
      characteristicsCsv(rows, decisions),
      characteristicsCsv(rows, decisions, { compared: true }),
      characteristicsMarkdown(rows, decisions, { title: "T" }),
      characteristicsMarkdown(rows, decisions, { title: "T", compared: "main" }),
      JSON.stringify(withoutPerson(rows)),
      JSON.stringify(ratingsChangeText([{ name: "A", rating: 1, by: BY, date: DAY }], [{ name: "A", rating: 2, by: BY, date: DAY }])),
    ];
    for (const text of all) {
      expect(text).not.toContain(BY);
      expect(text).not.toContain("Plantedrater");
      expect(text).not.toContain(DAY);
    }
  });
});
