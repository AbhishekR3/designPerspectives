/** Where the bar of quick edits stands when a person moved it (Wave 38a): the stored text, the nearest place inside the canvas, and a grip that something covers. */
import { describe, expect, it } from "vitest";
import { gripCovered, keepInside, readBarPlace, writeBarPlace } from "../../ui/src/canvas/quickBarPlace.js";

describe("the stored place", () => {
  it("comes back as it was written, in whole pixels", () => {
    expect(readBarPlace(writeBarPlace({ x: 120.4, y: -8.6 }))).toEqual({ x: 120, y: -9 });
  });

  it("is no place when there is none, or the text is something else", () => {
    for (const raw of [null, "", "120", "120,", "a,b", "1.5,2", "1,2,3", "999999,1", "NaN,NaN"]) expect(readBarPlace(raw), String(raw)).toBeNull();
  });
});

describe("keepInside", () => {
  const room = { left: 8, top: 100, right: 792, bottom: 592 };
  const bar = { width: 300, height: 34 };

  it("leaves a place with room for the bar as it is, and moves any other to the nearest one", () => {
    expect(keepInside({ x: 200, y: 300 }, bar, room)).toEqual({ x: 200, y: 300 });
    expect(keepInside({ x: 700, y: 20 }, bar, room)).toEqual({ x: 492, y: 100 });
    expect(keepInside({ x: -50, y: 900 }, bar, room)).toEqual({ x: 8, y: 558 });
  });

  it("keeps the grip in sight where the bar is wider than the canvas", () => {
    expect(keepInside({ x: 400, y: 300 }, { width: 900, height: 34 }, room)).toEqual({ x: 8, y: 300 });
  });
});

it("a grip is covered when something lies over any part of it", () => {
  const list = { left: 0, top: 200, right: 150, bottom: 500 };
  const grip = { width: 24, height: 34 };
  expect(gripCovered({ x: 140, y: 190 }, grip, [list])).toBe(true);
  // Only the grip counts: the rest of the bar may lie under something.
  expect(gripCovered({ x: 150, y: 300 }, grip, [list])).toBe(false);
  expect(gripCovered({ x: 60, y: 500 }, grip, [list])).toBe(false);
  expect(gripCovered({ x: 60, y: 300 }, grip, [])).toBe(false);
});
