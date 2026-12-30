/** What fits into a box close up (Wave 38c, ui/src/canvas/boxFit.ts): the room that each shape leaves, what gives way and in which order as a box gets lower or narrower, "+2" for the marks that are left out, warnings that never go, and nothing that needs more room than there is. */

import { describe, expect, it } from "vitest";
import { boxFit, cornerOf, descSize, kindSize, mostOfMark, roomIn, techWidth, type BoxFit, type BoxRoom, type BoxTexts, type MarkId } from "../../ui/src/canvas/boxFit.js";
import { markTextWidth, textWidth, wrapLines } from "../../ui/src/canvas/labelSize.js";

const SHAPES = ["box", "person", "database", "cache", "storage", "queue", "pipeline", "document", "cloud"];

/** Every mark at once, in the order of a box. */
const MARKS: BoxTexts["marks"] = [
  { id: "cost", text: "$4,580/mo" },
  { id: "characteristics", text: "★ Performance, Availability" },
  { id: "sensitive", text: "Sensitive: restricted" },
  { id: "usage", text: "Used hourly" },
  { id: "usedBy", text: "Used by 6" },
  { id: "notes", text: "Notes" },
  { id: "tradeoffs", text: "Tradeoffs 3" },
  { id: "contract", text: "Contract", icon: true },
  { id: "code", text: "Code" },
];
const DATABASE: BoxTexts = {
  name: "Database",
  size: 14,
  symbol: true,
  description: "Stores user registration information, hashed authentication credentials, access logs, and more than that.",
  more: false,
  kind: "Container",
  technologies: ["Oracle Database Schema"],
  marks: MARKS,
};
/** A room of this size, as in a plain box. */
const room = (w: number, h: number): BoxRoom => roomIn("box", w + 24, h + 16);
const fit = (o: Partial<BoxTexts> = {}, w = 201, h = 104): BoxFit => boxFit({ ...DATABASE, ...o }, room(w, h));

/** The heights of canvas.css: what the texts and the rows of marks take together, with 4 px between two of them. */
function height(t: BoxTexts, f: BoxFit): number {
  const parts = [Math.max(t.symbol ? t.size + 2 : 0, f.nameLines * t.size * 1.2)];
  if (f.descLines) parts.push(f.descLines * descSize(t.size) * 1.3);
  if (f.more) parts.push(12.5);
  if (f.kind) parts.push(kindSize(t.size) * 1.25);
  for (let row = 0; row < f.rows; row++) parts.push(14);
  return parts.reduce((sum, p) => sum + p, 0) + 4 * (parts.length - 1);
}
/** How many rows these marks take, laid side by side by hand. */
function rowsBy(marks: BoxTexts["marks"], counted: boolean, w: number): number {
  let [rows, used] = [0, 0];
  const widths = marks.map((m) => markTextWidth(m.text, 10) + 10 + (m.icon ? 13 : 0));
  for (const width of counted ? [...widths, markTextWidth("+0", 10) + 10] : widths) {
    if (!rows || used + 4 + Math.min(width, w) > w) [rows, used] = [rows + 1, Math.min(width, w)];
    else used += 4 + width;
  }
  return rows;
}

describe("the room in a shape", () => {
  it("is all of a box but a frame around it, and less in every other shape, at any size", () => {
    expect(roomIn("box", 225, 120)).toMatchObject({ w: 201, h: 104, top: 8, left: 12 });
    for (const [w, h] of [
      [225, 120],
      [120, 60],
      [400, 300],
    ] as const)
      for (const shape of SHAPES) {
        const [r, box] = [roomIn(shape, w, h), roomIn("box", w, h)];
        expect(r.w, `${shape} ${w}`).toBeLessThanOrEqual(box.w);
        expect(r.h, `${shape} ${h}`).toBeLessThanOrEqual(box.h);
        expect([r.w + r.left + r.right, r.h + r.top + r.bottom].map(Math.round), shape).toEqual([w, h]);
      }
  });

  it("is never nothing, however small the box in the file is", () => {
    for (const shape of SHAPES)
      for (const size of [0, 1, 5, 20]) {
        const r = roomIn(shape, size, size);
        for (const v of [r.w, r.h]) expect(v >= 1 && Number.isFinite(v), `${shape} ${size}`).toBe(true);
        for (const v of [r.top, r.bottom, r.left, r.right]) expect(Number.isFinite(v), `${shape} ${size}`).toBe(true);
        const f = boxFit(DATABASE, r);
        expect(f.nameLines).toBe(1);
      }
  });
});

describe("what gives way in a box that gets lower", () => {
  it("everything is there while it has room", () => {
    expect(fit({}, 201, 200)).toMatchObject({ nameLines: 1, descLines: 2, kind: true, kindWord: true, marks: MARKS.map((m) => m.id), left: [], onEdge: false });
  });

  it("first the second line of the description, then the marks that only tell more, then the rest of the description, and at last the line with the technology", () => {
    const seen: string[] = [];
    const marks = MARKS.filter((m) => m.id !== "contract");
    for (let h = 200; h >= 14; h--) {
      const f = fit({ marks }, 201, h);
      const what = `${f.descLines} ${f.left.length ? "some" : "all"} marks${f.onEdge ? " on the edge" : ""}${f.kind ? "" : " no technology"}`;
      if (seen.at(-1) !== what) seen.push(what);
    }
    // Where a row of marks has no room by one pixel, a line of the description, which is lower, has it.
    expect(seen).toEqual(["2 all marks", "1 all marks", "1 some marks", "0 some marks", "1 some marks on the edge", "0 some marks on the edge", "0 some marks on the edge no technology"]);
  });

  it("the owner's Database, 225 x 120: its technology is there, sensitive data is whole, and +3 stands for what has no room", () => {
    const four = MARKS.filter((m) => ["cost", "characteristics", "sensitive", "notes", "tradeoffs"].includes(m.id));
    const f = boxFit({ ...DATABASE, marks: four }, roomIn("database", 225, 120));
    expect(f).toMatchObject({ nameLines: 1, descLines: 1, kind: true, rows: 1, onEdge: false });
    expect(f.marks).toContain("sensitive");
    expect(f.left.length).toBe(3);
  });

  it("the cost is there before the notes, which tell less, in the owner's Database and Session Cache", () => {
    const some = (cost: string, ids: MarkId[]) => MARKS.filter((m) => ids.includes(m.id)).map((m) => (m.id === "cost" ? { ...m, text: cost } : m));
    const database = boxFit({ ...DATABASE, marks: some("$4,580/mo", ["cost", "characteristics", "sensitive", "notes", "tradeoffs"]) }, roomIn("database", 225, 120));
    expect(database).toMatchObject({ rows: 1, marks: ["cost", "sensitive"], left: ["characteristics", "notes", "tradeoffs"] });
    const cache = boxFit({ ...DATABASE, name: "Session Cache", marks: some("$540/mo", ["cost", "characteristics", "sensitive", "notes"]) }, roomIn("cache", 225, 120));
    expect(cache).toMatchObject({ rows: 1, marks: ["cost", "sensitive"], left: ["characteristics", "notes"] });
  });

  it("among the marks notes go first, then code, use, tradeoffs and driving characteristics, and cost last", () => {
    // Marks of one width, so that only their rank counts.
    const same = MARKS.map((m) => ({ id: m.id, text: "Same size" }));
    const gone: MarkId[][] = [];
    for (let h = 200; h >= 60; h--) {
      const { left } = fit({ description: "", marks: same }, 82, h);
      if (left.length && left.length !== gone.at(-1)?.length) gone.push(left);
    }
    const order = ["notes", "code", "usage", "usedBy", "tradeoffs", "characteristics", "cost"];
    expect(gone.length).toBeGreaterThan(3);
    for (const left of gone) expect([...left].sort()).toEqual(order.slice(0, left.length).sort());
    expect(gone.at(-1)).toHaveLength(7);
  });

  it("a mark that has room beside the others stays, also where a wider one that ranks higher has none", () => {
    const f = fit({ description: "", marks: MARKS.filter((m) => ["characteristics", "sensitive", "notes"].includes(m.id)) }, 201, 60);
    expect(f).toMatchObject({ rows: 1, marks: ["sensitive", "notes"], left: ["characteristics"] });
  });

  it("a mark that warns is never behind the count: without a row of its own it stands on the edge of the box", () => {
    for (let w = 40; w <= 300; w += 7)
      for (let h = 10; h <= 150; h += 3) {
        const f = fit({}, w, h);
        expect(f.left, `${w} x ${h}`).not.toContain("sensitive");
        expect(f.left, `${w} x ${h}`).not.toContain("contract");
        expect(f.rows === 0, `${w} x ${h}`).toBe(f.onEdge);
      }
    expect(fit({}, 96, 44)).toMatchObject({ onEdge: true, marks: ["sensitive", "contract"], kind: true });
    // Two of them that are too wide for the one row there is leave it to the description.
    expect(fit({}, 201, 65)).toMatchObject({ onEdge: true, marks: ["sensitive", "contract"], descLines: 2 });
  });

  it("the one more line of a stage or a file goes after the description, and before the kind", () => {
    const seen = new Set<string>();
    for (let h = 120; h >= 14; h--) {
      const f = fit({ more: true, marks: [] }, 177, h);
      seen.add(`${f.descLines} ${f.more} ${f.kind}`);
    }
    expect([...seen]).toEqual(["2 true true", "1 true true", "0 true true", "0 false true", "0 false false"]);
  });
});

describe("what fits", () => {
  const NAMES = [
    "API",
    "Personal Banking Customer",
    "Payments Gateway for the International Card Schemes and the Local Wallets",
    "customer-notification-preferences-service",
    "n".repeat(90),
    "お客様の口座情報サービス",
    "",
  ];

  it("needs no more room than there is, in every shape, at every size and with every length of a text", () => {
    let tried = 0;
    for (const shape of SHAPES)
      for (const [w, h] of [
        [120, 60],
        [160, 90],
        [200, 100],
        [225, 120],
        [260, 80],
        [420, 300],
      ] as const)
        for (const name of NAMES)
          for (const size of [8, 14, 22, 40])
            for (const description of ["", "Short.", DATABASE.description])
              for (const marks of [[], MARKS.slice(0, 2), MARKS]) {
                const t = { ...DATABASE, name, size, description, marks, symbol: shape !== "person" };
                const r = roomIn(shape, w, h);
                const f = boxFit(t, r);
                const what = `${shape} ${w}x${h}, "${name.slice(0, 20)}" ${size}, ${description.length} letters, ${marks.length} marks`;
                tried++;
                expect([...f.marks, ...f.left].sort(), what).toEqual(marks.map((m) => m.id).sort());
                expect(f.sideLeft + f.sideRight + r.w, what).toBeCloseTo(w, 5);
                // One line of the name is there whatever its size, and a name that stands alone may come nearer to the edges.
                const needs = height(t, f);
                if (f.kind) expect(needs, what).toBeLessThanOrEqual(h - f.top - f.bottom + 0.02);
                else if (f.nameLines > 1) expect(needs, what).toBeLessThanOrEqual(r.h + (r.crown?.h ?? 0) + r.spare * 2 + 0.02);
                expect(f.top >= 0 && f.bottom >= 0, what).toBe(true);
                if (f.rows)
                  expect(
                    rowsBy(
                      marks.filter((m) => f.marks.includes(m.id)),
                      f.left.length > 0,
                      r.w,
                    ),
                    what,
                  ).toBeLessThanOrEqual(f.rows);
              }
    expect(tried).toBe(9 * 6 * 7 * 4 * 3 * 3);
  });

  it("a name of several lines tells how wide it is, so that the symbol stands beside its words, and never less than it needs", () => {
    const name = "Mainframe Banking System";
    const f = fit({ name });
    expect(f.nameLines).toBe(2);
    expect(f.nameWidth).toBeLessThan(201 - 16 - 7);
    expect(wrapLines(name, 14 * 1.02, f.nameWidth!).lines).toBe(2);
    expect(fit({ name: "API" }).nameWidth).toBeNull();
  });

  it("technologies wider than the box take the room of the word before them", () => {
    expect(fit({ technologies: ["Java", "Spring MVC"] }).kindWord).toBe(true);
    expect(fit({ technologies: ["Java", "Spring Boot", "PostgreSQL", "Kafka", "Redis"] }).kindWord).toBe(false);
    // With none, the word is all there is.
    expect(fit({ kind: "System (other context) of a very long kind that no box holds", technologies: [] }).kindWord).toBe(true);
  });

  it("counts the logo before each technology that has one, and nothing for another", () => {
    // As wide as the names, with 1.35 and a gap of 0.3 for each logo (`--logo` in canvas.css, `.tech-logo` in base.css).
    expect(techWidth(["Kafka", "Our own store", "Redis"])).toBeCloseTo(textWidth("Kafka, Our own store, Redis", 1) + 2 * 1.65, 5);
    // The word "Container" has room beside a name, and not beside the same name with its logo.
    const w = (textWidth("Container · Kafka", 1) + 0.8) * kindSize(14);
    expect([fit({ technologies: ["Kafko"] }, w).kindWord, fit({ technologies: ["Kafka"] }, w).kindWord]).toEqual([true, false]);
  });

  it("a mark takes no more than the width that was counted for it where that is a guess, and where it is measured nothing holds it", () => {
    expect(mostOfMark({ text: "★ 支払い" })).toBeCloseTo(markTextWidth("★ 支払い", 10) + 10.1, 5);
    expect(mostOfMark({ text: "Ж", icon: true })).toBeCloseTo(markTextWidth("Ж", 10) + 23.1, 5);
    for (const text of ["Sensitive: restricted", "$4,580/mo", "~!"]) expect(mostOfMark({ text }), text).toBeUndefined();
  });

  it("in a cloud a short name may stand higher than a wide one", () => {
    const cloud = roomIn("cloud", 225, 120);
    const top = (name: string) => boxFit({ ...DATABASE, name, marks: [] }, cloud).top;
    expect(top("SMS Gateway"), "beside its symbol").toBeLessThan(top("Monitoring Platform of the Bank"));
  });

  it("a wide name does not begin under the badge in the upper left corner, and a short one stays where it is", () => {
    const box = roomIn("box", 225, 120);
    const full = { ...DATABASE, name: "Internet Banking System", description: DATABASE.description };
    expect(boxFit(full, box).top).toBe(box.top);
    const under = boxFit(full, box, cornerOf(8));
    expect(under.top).toBe(cornerOf(8).h);
    expect(under.kind).toBe(true);
    expect(height(full, under)).toBeLessThanOrEqual(120 - under.top - under.bottom + 0.02);
    for (const beside of [
      { ...full, name: "Database" },
      { ...full, description: "", marks: [] },
    ])
      expect(boxFit(beside, box, cornerOf(8))).toEqual(boxFit(beside, box));
    // In a very low box the technology is worth more.
    const low = roomIn("box", 225, 50);
    expect(boxFit({ ...full, marks: [] }, low, cornerOf(8))).toEqual(boxFit({ ...full, marks: [] }, low));
  });

  it("a description of any length is worked out at once", () => {
    const start = performance.now();
    for (let i = 0; i < 1000; i++) fit({ description: `${i} words `.repeat(20_000 / 8) });
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
