/** Reads a font file of the page (WOFF2, a variable font) for the tests: which characters it has, and how wide it draws them at a weight. */

import zlib from "node:zlib";

/** The names of the tables of a font that a WOFF2 file writes as a number, in the order of that number. */
const TABLES =
  "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill";

/** The tables of a font by their name. */
export type Font = (name: string) => Buffer;

/** WOFF2: a list of tables, then all of them in one Brotli stream. */
export function openFont(file: Buffer): Font {
  let at = 48; // the head of the file
  const number = () => {
    for (let v = 0; ;) {
      const byte = file[at++]!;
      v = v * 128 + (byte & 127);
      if (byte < 128) return v;
    }
  };
  let start = 0;
  const where = new Map<string, [number, number, boolean]>();
  for (let i = file.readUInt16BE(12); i > 0; i--) {
    const flags = file[at++]!;
    const name = (flags & 63) === 63 ? file.toString("latin1", at, (at += 4)) : TABLES.slice((flags & 63) * 5, (flags & 63) * 5 + 4);
    let length = number();
    // The outlines and their places are written in another form as a rule, every other table only when it says so.
    const other = ["glyf", "loca"].includes(name) ? flags >> 6 === 0 : flags >> 6 !== 0;
    if (other) length = number();
    where.set(name, [start, length, other]);
    start += length;
  }
  const all = zlib.brotliDecompressSync(file.subarray(at));
  return (name) => {
    const [from, length, other] = where.get(name)!;
    if (other) throw new Error(`the table ${name} is written in another form`);
    return all.subarray(from, from + length);
  };
}

/** The characters that a font has, each with the number of its drawing. */
export function charactersIn(font: Font): Map<number, number> {
  const map = font("cmap");
  const out = new Map<number, number>();
  for (let i = 0; i < map.readUInt16BE(2); i++) {
    const t = map.subarray(map.readUInt32BE(8 + i * 8));
    const format = t.readUInt16BE(0);
    if (format === 12)
      for (let g = 0; g < t.readUInt32BE(12); g++)
        for (let c = t.readUInt32BE(16 + g * 12); c <= t.readUInt32BE(20 + g * 12); c++) out.set(c, t.readUInt32BE(24 + g * 12) + c - t.readUInt32BE(16 + g * 12));
    else if (format === 4) {
      const segments = t.readUInt16BE(6) / 2;
      for (let g = 0; g < segments; g++) {
        const from = t.readUInt16BE(16 + segments * 2 + g * 2);
        const add = t.readUInt16BE(16 + segments * 4 + g * 2);
        const away = 16 + segments * 6 + g * 2;
        const range = t.readUInt16BE(away);
        for (let c = from; c <= t.readUInt16BE(14 + g * 2) && c < 0xffff; c++) out.set(c, ((range ? t.readUInt16BE(away + range + (c - from) * 2) : c) + add) & 0xffff);
      }
    } else throw new Error(`a list of characters of format ${format}`);
  }
  return out;
}

/** How wide a font with one axis, the weight, draws its characters at `weight`, as a share of the size of the font. */
export function widthsIn(font: Font, weight: number): (character: string) => number {
  const [size, own, variations] = [font("head").readUInt16BE(18), font("hhea").readUInt16BE(34), font("fvar")];
  const axis = variations.readUInt16BE(4);
  if (variations.readUInt16BE(8) !== 1 || variations.toString("latin1", axis, axis + 4) !== "wght") throw new Error("another axis than the weight");
  const [least, usual, most] = [4, 8, 12].map((o) => variations.readInt32BE(axis + o) / 65536) as [number, number, number];
  // Where the weight is between the usual one (0) and the last one (1 or -1), and then on the curve that the font has for it.
  const plain = weight < usual ? (weight - usual) / (usual - least) : (weight - usual) / (most - usual);
  const curve = font("avar");
  const point = (i: number): [number, number] => [curve.readInt16BE(10 + i * 4) / 16384, curve.readInt16BE(12 + i * 4) / 16384];
  let at = plain;
  for (let i = 1; i < curve.readUInt16BE(8); i++) {
    const [[x0, y0], [x1, y1]] = [point(i - 1), point(i)];
    if (plain >= x0 && plain <= x1 && x1 > x0) at = y0 + ((y1 - y0) * (plain - x0)) / (x1 - x0);
  }
  // What each drawing gains or loses there.
  const gains = font("HVAR");
  const store = gains.subarray(gains.readUInt32BE(4));
  const list = gains.subarray(gains.readUInt32BE(8));
  const place = (drawing: number): [number, number] => {
    if (!gains.readUInt32BE(8)) return [0, drawing];
    const [long, entry] = [list[0] === 1, list[1]!];
    const count = long ? list.readUInt32BE(2) : list.readUInt16BE(2);
    const bytes = ((entry >> 4) & 3) + 1;
    const value = list.readUIntBE((long ? 6 : 4) + Math.min(drawing, count - 1) * bytes, bytes);
    const bits = (entry & 15) + 1;
    return [value >>> bits, value & ((1 << bits) - 1)];
  };
  const regions = store.subarray(store.readUInt32BE(2));
  const share = (region: number): number => {
    const [from, peak, to] = [0, 2, 4].map((o) => regions.readInt16BE(4 + region * 6 + o) / 16384) as [number, number, number];
    if (peak === 0 || at === peak) return 1;
    if (at <= from || at >= to) return 0;
    return at < peak ? (at - from) / (peak - from) : (to - at) / (to - peak);
  };
  const gain = (drawing: number): number => {
    const [outer, inner] = place(drawing);
    const data = store.subarray(store.readUInt32BE(8 + outer * 4));
    const [rows, words, used] = [0, 2, 4].map((o) => data.readUInt16BE(o)) as [number, number, number];
    if (inner >= rows) return 0;
    const wide = (words & 0x8000) !== 0;
    const first = words & 0x7fff;
    const [big, small] = wide ? [4, 2] : [2, 1];
    let [p, sum] = [6 + used * 2 + inner * (first * big + (used - first) * small), 0];
    for (let i = 0; i < used; i++) {
      const bytes = i < first ? big : small;
      sum += data.readIntBE(p, bytes) * share(data.readUInt16BE(6 + i * 2));
      p += bytes;
    }
    return sum;
  };
  const [widths, drawings] = [font("hmtx"), charactersIn(font)];
  return (character) => {
    const drawing = drawings.get(character.codePointAt(0)!);
    if (drawing === undefined) throw new Error(`the font has no ${character}`);
    return (widths.readUInt16BE(Math.min(drawing, own - 1) * 4) + gain(drawing)) / size;
  };
}
