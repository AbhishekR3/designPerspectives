/** The review of an import draft in words (COD-02, COD-17, ui/src/drafts/importReviewText.ts): what counts as accepted without a check, "You" or the person's name, and who answered in the guided import. */

import { describe, expect, it } from "vitest";
import type { ReviewDecision, ReviewLevel } from "../../src/shared/types.js";
import { acceptedText, acceptedUnchecked, answeredText } from "../../ui/src/drafts/importReviewText.js";

describe("acceptedUnchecked", () => {
  it("is an accepted item that dp could not check, and nothing else", () => {
    const yes: string[] = [];
    for (const decision of ["pending", "accepted", "rejected"] satisfies ReviewDecision[])
      for (const level of ["verified", "partly", "unverified"] satisfies ReviewLevel[]) if (acceptedUnchecked({ decision, level })) yes.push(`${decision} ${level}`);
    expect(yes).toEqual(["accepted unverified"]);
  });
});

describe("acceptedText", () => {
  it("says You for the person who reads it, and without sign-in", () => {
    expect(acceptedText("anna", "anna")).toBe("You accepted this; dp could not check it");
    expect(acceptedText(undefined, "anna")).toBe("You accepted this; dp could not check it");
    expect(acceptedText(undefined, null)).toBe("You accepted this; dp could not check it");
    // The name of an earlier sign-in, read where nobody signs in.
    expect(acceptedText("anna", null)).toBe("You accepted this; dp could not check it");
  });

  it("names another person", () => {
    expect(acceptedText("anna", "bo")).toBe("anna accepted this; dp could not check it");
  });
});

describe("answeredText", () => {
  it("names who answered, or says nothing", () => {
    expect(answeredText({})).toBeNull();
    expect(answeredText({ answeredBy: [] })).toBeNull();
    expect(answeredText({ answeredBy: ["anna"] })).toBe("Answered by anna in the guided import.");
    expect(answeredText({ answeredBy: ["anna", "bo"] })).toBe("Answered by anna and bo in the guided import.");
    expect(answeredText({ answeredBy: ["anna", "bo", "cy"] })).toBe("Answered by anna, bo and cy in the guided import.");
  });
});
