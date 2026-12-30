/** The typeface that dp ships (Wave 38c, `ui/src/fonts/`): which of its files a text needs, for every character and by a second way, and the rule that brings a file into a picture. */

import fs from "node:fs";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { FONT_NAME, fontRule, PART_RANGES, partsFor, type FontPart } from "../../ui/src/fonts/parts.js";

const PARTS = Object.keys(PART_RANGES) as FontPart[];
const bytesOf = (part: FontPart) => fs.readFileSync(`ui/src/fonts/inter-${part}.woff2`);

/** The second way: every code of every range written out, part after part, so that a later one takes the place of an earlier one, as in a browser. */
function writtenOut(parts: readonly FontPart[]): Map<number, FontPart> {
  const out = new Map<number, FontPart>();
  for (const part of parts)
    for (const piece of PART_RANGES[part].split(",")) {
      const [, from, to] = /^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/.exec(piece.trim())!;
      for (let code = Number(`0x${from}`); code <= Number(`0x${to ?? from}`); code++) out.set(code, part);
    }
  return out;
}
const partOf = writtenOut(PARTS);

/** The names of the tables of a font that a WOFF2 file writes as a number, in the order of that number. */
const TABLES =
  "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill";

/** The characters that a font file really has, read from the file itself (WOFF2: a list of tables, then all of them in one Brotli stream). */
function charactersIn(file: Buffer): Set<number> {
  let at = 48; // the head of the file
  const number = () => {
    for (let v = 0; ;) {
      const byte = file[at++]!;
      v = v * 128 + (byte & 127);
      if (byte < 128) return v;
    }
  };
  let start = 0;
  let where: [number, number] = [0, 0];
  for (let i = file.readUInt16BE(12); i > 0; i--) {
    const flags = file[at++]!;
    const name = (flags & 63) === 63 ? file.toString("latin1", at, (at += 4)) : TABLES.slice((flags & 63) * 5, (flags & 63) * 5 + 4);
    let length = number();
    // The outlines and their places are written in another form as a rule, every other table only when it says so.
    if (["glyf", "loca"].includes(name) ? flags >> 6 === 0 : flags >> 6 !== 0) length = number();
    if (name === "cmap") where = [start, length];
    start += length;
  }
  const map = zlib.brotliDecompressSync(file.subarray(at)).subarray(where[0], where[0] + where[1]);
  const out = new Set<number>();
  for (let i = 0; i < map.readUInt16BE(2); i++) {
    const t = map.subarray(map.readUInt32BE(8 + i * 8));
    const format = t.readUInt16BE(0);
    if (format === 12) for (let g = 0; g < t.readUInt32BE(12); g++) for (let c = t.readUInt32BE(16 + g * 12); c <= t.readUInt32BE(20 + g * 12); c++) out.add(c);
    else if (format === 4) {
      const segments = t.readUInt16BE(6) / 2;
      for (let g = 0; g < segments; g++) for (let c = t.readUInt16BE(16 + segments * 2 + g * 2); c <= t.readUInt16BE(14 + g * 2) && c < 0xffff; c++) out.add(c);
    } else throw new Error(`a list of characters of format ${format}`);
  }
  return out;
}

describe("which files a text needs", () => {
  it("is right for every character up to U+FFFF: the last part that has it, and none for all the others", () => {
    const wrong: string[] = [];
    for (const [code, part] of partOf) {
      const got = partsFor(String.fromCharCode(code), PARTS);
      if (got.length !== 1 || got[0] !== part) wrong.push(`U+${code.toString(16)}: ${got} instead of ${part}`);
    }
    expect(wrong).toEqual([]);
    // Each part is the one for some characters, so none of the files is there for nothing.
    expect([...new Set(partOf.values())].sort()).toEqual([...PARTS].sort());
    const others: string[] = [];
    for (let code = 0; code <= 0xffff; code++) if (!partOf.has(code)) others.push(String.fromCharCode(code));
    expect(others.length).toBeGreaterThan(60_000);
    expect(partsFor(others.join(""), PARTS)).toEqual([]);
  });

  it("takes only from what is there: an export has the Latin letters alone", () => {
    const latin: FontPart[] = ["latin-ext", "latin"];
    const here = writtenOut(latin);
    for (const code of partOf.keys()) expect(partsFor(String.fromCharCode(code), latin), `U+${code.toString(16)}`).toEqual(here.has(code) ? [here.get(code)] : []);
    expect(partsFor("Zażółć", latin)).toEqual(latin);
    expect(partsFor("Оплата Πληρωμή", latin)).toEqual(["latin"]); // the space between them
    expect(partsFor("anything", [])).toEqual([]);
  });

  it("is what all the characters of a text need together, in the order of the parts, however long it is", () => {
    const text = "Płatności, Πληρωμή, Оплата, Thanh toán, ᾠδή";
    const needed = new Set([...text].map((c) => partOf.get(c.charCodeAt(0))));
    expect(partsFor(text, PARTS)).toEqual(PARTS.filter((p) => needed.has(p)));
    expect(partsFor("Payments ".repeat(1_000_000), PARTS)).toEqual(["latin"]);
  });

  it("is nothing for Chinese, an arrow, a star and an emoji, which are drawn in a font of the computer", () => {
    for (const text of ["支払い", "→", "★", "\u{1F4B3}", ""]) expect(partsFor(text, PARTS), text).toEqual([]);
  });
});

describe("the files", () => {
  it("there is one for each part, each a font, and the licence lies beside them", () => {
    const there = fs.readdirSync("ui/src/fonts").filter((f) => f.endsWith(".woff2"));
    expect(there.sort()).toEqual(PARTS.map((p) => `inter-${p}.woff2`).sort());
    for (const part of PARTS) expect(bytesOf(part).subarray(0, 4).toString("latin1"), part).toBe("wOF2");
    expect(fs.existsSync("ui/src/fonts/OFL.txt")).toBe(true);
  });

  it("each has the characters that its range promises, and none that nobody would ask it for", () => {
    const has = new Map(PARTS.map((p) => [p, charactersIn(bytesOf(p))]));
    const inInter = new Set([...has.values()].flatMap((s) => [...s]));
    expect(inInter.size).toBeGreaterThan(1200);
    for (const part of PARTS) {
      const promised = new Set([...writtenOut([part]).keys()].filter((c) => inInter.has(c)));
      const shown = (codes: Iterable<number>) => [...codes].map((c) => `U+${c.toString(16)}`);
      expect(shown([...has.get(part)!].filter((c) => !promised.has(c))), `${part}: in the file, not in its range`).toEqual([]);
      expect(shown([...promised].filter((c) => !has.get(part)!.has(c))), `${part}: in its range, not in the file`).toEqual([]);
    }
  });

  it("the page names the file with the Latin letters, so that it is asked for before the script is read", () => {
    const page = fs.readFileSync("static/index.html", "utf-8");
    expect(page).toMatch(/<link rel="preload" href="\/assets\/inter-latin\.woff2" as="font" type="font\/woff2" crossorigin/);
    expect(page.match(/woff2"/g)!.length).toBe(2); // the address and the type: no other file
  });
});

describe("the rule that brings a part into a picture", () => {
  it("has the name that the texts ask for, every weight, the bytes themselves and the characters they are for", () => {
    for (const part of PARTS) {
      const base64 = bytesOf(part).toString("base64");
      const rule = fontRule(part, base64);
      const [, inside] = /^@font-face\{(.*)\}$/.exec(rule)!;
      // Not a plain split: a data: address holds a ";".
      const said = Object.fromEntries([...inside!.matchAll(/([\w-]+):((?:url\([^)]*\)|[^;])+)/g)].map((m) => [m[1], m[2]]));
      expect(Object.keys(said).sort(), part).toEqual(["font-family", "font-weight", "src", "unicode-range"]);
      expect(said["font-family"]).toBe(FONT_NAME);
      expect(said["font-weight"]).toBe("100 900");
      expect(said["unicode-range"]).toBe(PART_RANGES[part]);
      const [, held] = /^url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\("woff2"\)$/.exec(said.src!)!;
      expect(Buffer.from(held!, "base64").equals(bytesOf(part)), part).toBe(true);
    }
  });
});
