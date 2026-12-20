/** BMO's note text (Wave 2b, security re-check): the trailing-white-space trim of an object note and a comment equals the old pattern's on random text, and a note with 200,000 spaces inside it is read in linear time. */
import { describe, expect, it } from "vitest";
import { noteItems } from "../../src/assistant/packNotes.js";
import { buildIndex, NOTES_KEY, setProp } from "../../src/core/modelEdits.js";
import { demoWs } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

const old = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
const ALPHABET = [" ", "\t", "\r", "\n", " ", " ", "﻿", "a", "b"];

describe("the text of a note", () => {
  const ws = demoWs();
  const id = [...buildIndex(ws).elements.keys()][0]!;
  const read = (note: string): string => {
    setProp(buildIndex(ws).el(id), NOTES_KEY, note);
    return noteItems(ws, [id])[0]?.text ?? "";
  };

  it("ends where the old pattern ended it, on random strings of white space and letters", () => {
    let seed = 12345;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 300; i++) {
      const s = Array.from({ length: Math.floor(rnd() * 12) }, () => ALPHABET[Math.floor(rnd() * ALPHABET.length)]!).join("");
      const text = read(s);
      if (!s.trim()) expect(text).toBe("");
      else expect(text.endsWith(`${old(s)}\n`), JSON.stringify(s)).toBe(true);
    }
  });

  it("is read within 300 ms when 200,000 spaces sit inside it", () => {
    const note = `a${" ".repeat(200_000)}b`;
    const t0 = performance.now();
    const text = read(note);
    const ms = performance.now() - t0;
    expect(text).toContain(note);
    expect(ms, `took ${ms.toFixed(0)} ms`).toBeLessThan(300 * scaleFactor);
  });
});
