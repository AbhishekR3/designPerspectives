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
  it("a text with no words to take out is only too long", () => {
    expect(descriptionRoom("x".repeat(MAX_DESCRIPTION + 1))).toEqual({ says: "Too long: shorten it.", tooLong: true });
  });
});
