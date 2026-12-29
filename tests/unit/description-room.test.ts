/** The box "Describe the system" (COD-02): how long the text is and how much room there is, said in words, while the limit counts bytes. */

import { describe, expect, it } from "vitest";
import { MAX_DESCRIPTION_BYTES } from "../../src/assistant/tasks.js";
import { ABOUT_WORDS, descriptionRoom, MAX_DESCRIPTION } from "../../ui/src/pages/describeDraft.js";

describe("the room for a description", () => {
  it("has the limit of the server, and never says bytes", () => {
    expect(MAX_DESCRIPTION).toBe(MAX_DESCRIPTION_BYTES);
    for (const text of ["", "one", "word ".repeat(30_000), "x".repeat(MAX_DESCRIPTION + 1)]) expect(descriptionRoom(text).says).not.toMatch(/bytes|KB/i);
  });
  it("says how many words there are and about how many fit", () => {
    expect(descriptionRoom("  \n ")).toEqual({ says: "Room for about 10,000 words.", tooLong: false });
    expect(descriptionRoom("Shop")).toEqual({ says: "1 word. There is room for about 10,000.", tooLong: false });
    expect(descriptionRoom("Customers  buy\nin the shop.").says).toMatch(/^5 words\./);
  });
  it("what it says fits does fit, in plain English", () => {
    expect(descriptionRoom("words ".repeat(ABOUT_WORDS)).tooLong).toBe(false);
  });
  it("says how much to take out of a text that is too long, and that this is enough", () => {
    const text = "service ".repeat(8_000);
    const { says, tooLong } = descriptionRoom(text);
    expect([tooLong, says]).toEqual([true, "8,000 words: too long. Take out about 320 words."]);
    expect(descriptionRoom("service ".repeat(8_000 - 320)).tooLong).toBe(false);
  });
  it("goes by the words of the text itself, once there are some: long ones, and those of another alphabet", () => {
    const room = (text: string) => Number(/room for about ([\d,]+)/.exec(descriptionRoom(text).says)?.[1]?.replaceAll(",", ""));
    for (const [word, fits] of [
      ["service ", 7_600],
      ["authentication ", 4_000],
      ["платёж ", 4_700],
    ] as const) {
      expect(room(word.repeat(100)), word).toBe(fits);
      expect(descriptionRoom(word.repeat(fits)).tooLong, word).toBe(false);
      // Nearly full, the room it says is still the room there is.
      expect(room(word.repeat(fits - 1)), word).toBe(fits);
      expect(descriptionRoom(word.repeat(Math.ceil(fits * 1.05))).tooLong, word).toBe(true);
    }
  });
  it("never says that there is less room than what is there and fits", () => {
    for (const [word, n] of [
      ["words ", 10_200],
      ["service ", 7_650],
      ["tests ", 10_000],
    ] as const) {
      const { says, tooLong } = descriptionRoom(word.repeat(n));
      expect([says, tooLong], word).toEqual([`${n.toLocaleString("en-US")} words. That is about all there is room for.`, false]);
    }
  });
  it("a text without spaces is counted in characters", () => {
    expect(descriptionRoom("支付".repeat(50)).says).toBe("100 characters. There is room for about 20,000.");
    expect(descriptionRoom(`${"支付服务".repeat(30)}\n`.repeat(200))).toEqual({ says: "24,200 characters: too long. Take out about 3,610 characters.", tooLong: true });
    expect(descriptionRoom("x".repeat(MAX_DESCRIPTION + 1))).toEqual({ says: "61,441 characters: too long. Take out about 10 characters.", tooLong: true });
  });
  it("blanks alone are no text", () => {
    expect(descriptionRoom("\n".repeat(MAX_DESCRIPTION + 1))).toEqual({ says: "Too long: shorten it.", tooLong: true });
  });
});
