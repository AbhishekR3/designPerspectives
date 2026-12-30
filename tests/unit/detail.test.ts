/** How much a box says by how far the diagram is zoomed out (Wave 38c, ui/src/canvas/detail.ts): the borders between near, middle and far on the way out and back in, and the size of a name in the middle and far, for short, long, broken, missing and non-Latin names and for each shape of a box. */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { roomIn } from "../../ui/src/canvas/boxFit.js";
import { detailAt, detailSizes, type BoxText, type Detail, type NameSize } from "../../ui/src/canvas/detail.js";
import { textWidth, wrapLines } from "../../ui/src/canvas/labelSize.js";
import { LAYOUT_LIMITS as L } from "../../ui/src/layoutLimits.js";

const LEVELS: Detail[] = ["near", "middle", "far"];

describe("the level at a zoom", () => {
  /** The levels on a way through these zooms, one after the other. */
  const along = (from: Detail, ...zooms: number[]) => {
    let level = from;
    return zooms.map((z) => (level = detailAt(z, level, L)));
  };

  it("on the way out, near ends below 0.65 and the middle below 0.40; a border itself still counts as the closer level", () => {
    expect([L.nearFrom, L.middleFrom]).toEqual([0.65, 0.4]);
    expect(along("near", 2.5, 1, 0.66, 0.65, 0.649, 0.5, 0.4, 0.399, 0.1)).toEqual(["near", "near", "near", "near", "middle", "middle", "middle", "far", "far"]);
  });

  it("on the way back in, a level changes 6 % later than on the way out", () => {
    expect(along("far", 0.1, 0.4, 0.42, 0.4241, 0.65, 0.68, 0.6891, 2.5)).toEqual(["far", "far", "far", "middle", "middle", "middle", "near", "near"]);
  });

  it("a jump goes straight over the middle, both ways", () => {
    expect(along("near", 0.2, 1, 0.2)).toEqual(["far", "near", "far"]);
  });

  it("a zoom that trembles by less than the step changes the level at most once, whichever side it comes from", () => {
    for (const border of [L.nearFrom, L.middleFrom])
      for (const was of LEVELS) {
        const levels = along(was, ...Array.from({ length: 40 }, (_, i) => border * (1.03 + (i % 2 ? 0.028 : -0.028))));
        // It may have come from far away and lands in its level at the first look.
        const changes = levels.slice(1).filter((l, i) => l !== levels[i]);
        expect(changes.length, `${was} at ${border}`).toBeLessThanOrEqual(1);
      }
  });

  it("asked again at the same zoom, the answer stays: a level never leads on to another one by itself", () => {
    for (let z = 0.1; z < 1; z += 0.001)
      for (const was of LEVELS) {
        const level = detailAt(z, was, L);
        expect(detailAt(z, level, L), `${was} at ${z}`).toBe(level);
      }
  });
});

/** The room that a box of the usual size, 225 x 120 (`NODE_W` and `NODE_H` in ui/src/canvas/layout.ts), leaves for its texts, as BoxesAndLines.tsx asks for it. */
const roomOf = (type: string) => {
  const { w, h, spare } = roomIn(type, 225, 120);
  const air = type === "person" ? 0 : 4;
  return { w, h: h - air, spare: spare * 2 + air };
};
const ROOMS = {
  box: roomOf("box"),
  person: roomOf("person"),
  database: roomOf("database"),
  cache: roomOf("cache"),
  storage: roomOf("storage"),
  queue: roomOf("queue"),
  pipeline: roomOf("pipeline"),
  document: roomOf("document"),
  cloud: roomOf("cloud"),
};
type Shape = keyof typeof ROOMS;
const SHAPES = Object.keys(ROOMS) as Shape[];
const BOX = ROOMS.box;
const NEAR = 14;
const sizes = (name: string, { second = "Container", ...o }: Partial<Omit<BoxText, "second"> & { second: string }> = {}) =>
  detailSizes({ name, second: textWidth(second, 1), size: NEAR, symbol: true, ...BOX, ...o });

/** In canvas.css: the height of a line of a name. A name is drawn a little bolder than the widths were measured. */
const LINE = 1.15;
const BOLD = 1.02;
const height = (name: string, s: NameSize, w: number) => wrapLines(name.replace(/-(?=\S)/g, "- "), s.size * BOLD, w).lines * s.size * LINE;
const widestWord = (name: string) => Math.max(...name.split(/\s+/).map((word) => textWidth(word, BOLD)));

const NAMES = [
  "API",
  "Database",
  "API Application",
  "Mainframe Banking System",
  "Single-Page Application",
  "Personal Banking Customer",
  "Order & Returns",
  "Recommendation service",
  "Payments Gateway for the Card Schemes",
  "customer-notification-preferences-service",
];
/** Names of three to eleven words, so that every size between the limits comes up. */
const LONGER = Array.from({ length: 9 }, (_, i) =>
  "Payment gateway for the card schemes and local wallets worldwide"
    .split(" ")
    .concat("today")
    .slice(0, i + 3)
    .join(" "),
);

describe("the size of a name", () => {
  it("is larger in the middle than near, and largest far, where nothing else is in the box", () => {
    expect(sizes("API Application")).toMatchObject({ middle: { size: 21 }, far: { size: 34 } });
    for (const name of ["API", "Database", "API Application", "Mainframe Banking System"]) {
      const s = sizes(name);
      expect(s.middle.size, name).toBeGreaterThan(NEAR);
      expect(s.far.size, name).toBeGreaterThan(s.middle.size);
    }
  });

  it("has a limit, so that a short name does not shout beside the others, however large its box is", () => {
    for (const room of [BOX, { w: 900, h: 600 }]) for (const name of ["i", "API", "Web"]) expect(sizes(name, room)).toMatchObject({ middle: { size: 21 }, far: { size: 34 } });
  });

  it("is never smaller than near, and never larger than the box holds: in every shape, in at most three lines and with every word whole", () => {
    for (const shape of SHAPES)
      for (const name of NAMES) {
        const room = ROOMS[shape];
        const s = sizes(name, room);
        // In the middle the symbol stands beside the name and the second line below it, or neither of the two is there.
        const beside = s.second === null ? { w: 0, h: 0 } : { w: s.middle.size * 1.15 + 7, h: s.second * 1.45 + 4 };
        for (const [level, at, w, h] of [
          ["middle", s.middle, room.w - beside.w, room.h - beside.h],
          ["far", s.far, room.w, room.h],
        ] as const) {
          const what = `${name}, ${shape}, ${level}: ${at.size}`;
          expect(at.size, what).toBeGreaterThanOrEqual(NEAR);
          expect(at.lines, what).toBeLessThanOrEqual(3);
          if (at.size === NEAR) continue; // as near, whatever it needs
          expect(height(name, at, w), what).toBeLessThanOrEqual(Math.min(h, at.lines * at.size * LINE) + 1e-6);
          expect(at.width, what).toBeLessThanOrEqual(Math.ceil(w));
        }
      }
  });

  it("is the largest that fits: one more would need a fourth line, more height, or a word that is broken", () => {
    const found = new Set<number>();
    for (const shape of SHAPES)
      for (const name of [...NAMES.filter((n) => !n.includes("-")), ...LONGER]) {
        const { w, h } = ROOMS[shape];
        const { size } = sizes(name, { w, h }).far;
        if (size === 34) continue;
        found.add(size);
        const more = { size: size + 1, lines: 3, width: w };
        const fits = height(name, more, w) <= Math.min(h, 3 * more.size * LINE) && widestWord(name) * more.size <= w;
        expect(fits, `${name}, ${shape}: ${size}`).toBe(false);
      }
    // From the first size above near on.
    expect([...found].sort((a, b) => a - b).slice(0, 3)).toEqual([NEAR, NEAR + 1, NEAR + 2]);
  });

  it("a box with less room has a smaller name: a person, a database, a queue, a cloud", () => {
    const far = (name: string, shape: Shape) => sizes(name, ROOMS[shape]).far.size;
    for (const [name, smaller] of [
      ["Personal Banking Customer", ["person", "database", "cache", "storage", "cloud"]],
      ["Payment Event Store", ["queue", "cache", "storage", "cloud"]],
    ] as const)
      for (const shape of smaller) expect(far(name, shape), `${name}, ${shape}`).toBeLessThan(far(name, "box"));
    // Less room makes a name smaller step by step, never larger.
    const byWidth = Array.from({ length: 30 }, (_, i) => sizes("Payment Event Store", { w: 80 + i * 10 }).far.size);
    expect(byWidth).toEqual([...byWidth].sort((a, b) => a - b));
    expect(new Set(byWidth).size).toBeGreaterThan(5);
    // In a low box one line is no higher than the box.
    for (let h = 17; h < 40; h++) expect(sizes("API", { h }).far.size * LINE, `${h} high`).toBeLessThanOrEqual(h);
  });

  it("a long word stays whole down to 17; one that would be smaller is broken instead, at 20 or less", () => {
    const word = (letters: number) => sizes("n".repeat(letters)).far;
    const whole = (letters: number) => widestWord("n".repeat(letters)) * word(letters).size <= BOX.w;
    const all = Array.from({ length: 30 }, (_, i) => i + 6);
    // The words that are whole come first, in sizes that fall to 17, and then the broken ones start at 20.
    const last = Math.max(...all.filter(whole));
    expect(all.filter(whole)).toEqual(all.filter((n) => n <= last));
    expect(word(last).size).toBe(17);
    expect(word(last + 1).size).toBe(20);
    for (const n of all.filter((n) => n > last)) {
      expect(word(n).size, `${n} letters`).toBeLessThanOrEqual(20);
      expect(height("n".repeat(n), word(n), BOX.w)).toBeLessThanOrEqual(BOX.h);
    }
  });

  it("a line may end after a hyphen, so the parts of such a name count as words", () => {
    const name = "notification-preferences-service";
    expect(sizes(name).far.size).toBe(sizes("notification- preferences- service").far.size);
    expect(sizes(name).far.size).toBeGreaterThan(sizes(name.replaceAll("-", "x")).far.size);
  });

  it("a size set by hand larger than the limits is kept at every level", () => {
    const s = sizes("API", { size: 40 });
    expect([s.middle.size, s.far.size]).toEqual([40, 40]);
  });

  it("a name with large letters gets only the lines that end inside the box, near its edges at most", () => {
    const s = sizes("Internet Banking System", { size: 40 });
    expect([s.middle, s.far]).toMatchObject([
      { size: 40, lines: 2 },
      { size: 40, lines: 2 },
    ]);
    for (const shape of SHAPES)
      for (let size = 14; size <= 40; size++)
        for (const name of ["Internet Banking System", ...LONGER]) {
          const { h, spare } = ROOMS[shape];
          for (const at of Object.values(sizes(name, { ...ROOMS[shape], size })).filter((v) => typeof v === "object" && v !== null))
            if (at.lines > 1) expect(at.lines * at.size * LINE, `${name}, ${shape}, ${size}`).toBeLessThanOrEqual(h + spare);
        }
  });

  it("a box narrower than its letters is worked out too, and its name keeps a width", () => {
    // In a process of its own: what once went wrong here was a loop without an end, which no time limit of a test can stop.
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const script = `
      const { detailSizes } = await import("./ui/src/canvas/detail.js");
      const { wrapLines } = await import("./ui/src/canvas/labelSize.js");
      const wrong = [];
      let tried = 0;
      for (const name of ["i", "API", "Internet Banking System", "口座"])
        for (let size = 8; size <= 40; size++)
          for (let w = 1; w <= 120; w++) {
            const { lines, widest } = wrapLines(name, size, w);
            const s = detailSizes({ name, second: 5, size, symbol: true, w, h: 100, spare: 14 });
            const all = [lines, widest, s.middle.width, s.middle.lines, s.far.width, s.far.lines];
            tried++;
            if (!all.every((v) => Number.isFinite(v) && v > 0)) wrong.push([name, size, w, all]);
          }
      console.log(JSON.stringify({ tried, wrong: wrong.slice(0, 5) }));`;
    const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: root, encoding: "utf-8", timeout: 15_000 });
    expect(JSON.parse(out)).toEqual({ tried: 4 * 33 * 120, wrong: [] });
  });

  it("a box without a name gives finite sizes and no width", () => {
    for (const name of ["", " "]) {
      const s = sizes(name);
      expect(s.middle.width, JSON.stringify(name)).toBeLessThan(10);
      for (const at of [s.middle, s.far]) expect(Number.isFinite(at.size) && at.size >= NEAR && at.size <= 34, JSON.stringify(at)).toBe(true);
    }
  });

  it("a very long name stays at its size of near, in three lines, and is worked out at once", () => {
    const start = performance.now();
    for (const name of ["n".repeat(100), "n".repeat(20_000), "one word after the other ".repeat(5), "one word after the other ".repeat(2_000)]) {
      const s = sizes(name);
      expect(s).toMatchObject({ middle: { size: NEAR, lines: 3 }, far: { size: NEAR, lines: 3 }, second: null });
      expect(s.far.width).toBe(BOX.w);
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("letters outside Latin are counted as wide as they are drawn: a Japanese name is smaller than a Latin one with as many letters", () => {
    const far = (name: string) => sizes(name).far;
    // A sign as wide as it is high: no more of them in a line than the size leaves.
    const signs = "口座情報";
    expect(far(signs).size * signs.length).toBeLessThanOrEqual(BOX.w);
    expect(far(signs).size).toBeGreaterThanOrEqual(NEAR);
    expect(far("お客様の口座情報サービス").size).toBeLessThan(far("n".repeat(12)).size);
    // Greek and Cyrillic letters are between the two.
    expect(far("Верификация").size).toBeLessThan(far("n".repeat(11)).size);
    for (const name of ["Платёжный сервис", "Υπηρεσία Πληρωμών", "支払いサービス管理", "خدمة الدفع", "🏦 Bank"]) {
      const s = sizes(name);
      expect(height(name, s.far, BOX.w), name).toBeLessThanOrEqual(BOX.h);
      expect(s.far.size, name).toBeGreaterThan(NEAR);
    }
  });
});

describe("the second line in the middle", () => {
  it("is as large as it fits in one line, from 10 to 14", () => {
    const second = (text: string, o = {}) => sizes("API", { second: text, ...o }).second!;
    expect(second("Go")).toBe(14);
    const some = second("Oracle Database Schema 12c");
    expect(some).toBeLessThan(14);
    expect(some).toBeGreaterThan(10);
    expect(textWidth("Oracle Database Schema 12c", some)).toBeLessThanOrEqual(BOX.w);
    expect(second("Kubernetes, Terraform, PostgreSQL, Kafka, Redis, Java, Spring MVC")).toBe(10);
    expect(second("")).toBe(14);
  });

  it("goes, and the symbol with it, where the name needs the room near already; the name then has the whole box", () => {
    const long = "Payments Gateway for the International Card Schemes and the Local Wallets";
    const s = sizes(long);
    expect(s.second).toBeNull();
    expect(s.middle.size).toBeLessThan(21);
    expect(s.middle).toEqual(s.far);
    // Without a symbol, and in a box that is wider, the line is back.
    expect(sizes(long, { w: 400 }).second).not.toBeNull();
    expect(sizes("API").second).not.toBeNull();
  });

  it("goes in a box that is too low for both, however short the name", () => {
    // The Database at 225 x 60: its ends leave less than one line of the name beside the second line.
    expect(sizes("Database", { h: 30 }).second).toBeNull();
    expect(sizes("Database", { h: 8 }).second).toBeNull();
    expect(sizes("Database", { h: 41 }).second).toBe(14);
  });

  it("the name leaves room for the symbol before it: a person, who has none there, has a larger name", () => {
    const name = "NotificationService";
    expect(sizes(name, { symbol: false }).middle.size).toBeGreaterThan(sizes(name).middle.size);
    expect(sizes(name, { symbol: false }).far).toEqual(sizes(name).far);
  });
});
