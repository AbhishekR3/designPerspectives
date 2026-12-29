/** An error as a page shows it (Wave 32b): what each browser calls "no answer" is one sentence that says what to do, and every other error keeps its own words. */
import { describe, expect, it } from "vitest";
import { errorMessage, NO_ANSWER_TEXT } from "../../ui/src/common/errorText.js";

describe("an error as a page shows it", () => {
  it("no answer at all: one sentence, whatever the browser calls it", () => {
    for (const words of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "fetch failed"]) expect(errorMessage(new TypeError(words))).toBe(NO_ANSWER_TEXT);
  });

  it("every other error keeps its words", () => {
    expect(errorMessage(new TypeError("x is not a function"))).toBe("x is not a function");
    // An answer of the server that happens to hold the same words is an answer.
    expect(errorMessage(new Error("Failed to fetch"))).toBe("Failed to fetch");
    expect(errorMessage("plain text")).toBe("plain text");
  });
});
