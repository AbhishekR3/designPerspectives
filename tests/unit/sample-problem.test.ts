/** The browser's check of one sample field (RUN-01, src/shared/samples.ts `sampleProblem`): the refusal for a text over 1,000 characters that differs from the stored one, counted after cleaning, for a relationship, a stage and a flow step. */

import { describe, expect, it } from "vitest";
import { SAMPLE_MAX, sampleProblem, sampleTooLong } from "../../src/shared/samples.js";
import { trimNewlines, trimSample } from "../../src/shared/text.js";

describe("sampleProblem", () => {
  it("accepts a text of exactly 1,000 characters and refuses 1,001, with the sentence of the server", () => {
    expect(SAMPLE_MAX).toBe(1000);
    expect(sampleProblem("a".repeat(1000), "", "this relationship")).toBeNull();
    expect(sampleProblem("a".repeat(1001), "", "this relationship")).toBe("The sample for this relationship is too long: 1,000 characters at most (yours is 1,001).");
  });

  it("names the holder: a stage, a step", () => {
    expect(sampleProblem("a".repeat(1500), "", 'stage "Mask PII"')).toBe('The sample for stage "Mask PII" is too long: 1,000 characters at most (yours is 1,500).');
    expect(sampleProblem("a".repeat(1001), "", "step 2", trimNewlines)).toBe("The sample for step 2 is too long: 1,000 characters at most (yours is 1,001).");
  });

  it("is the same sentence as `sampleTooLong`, with thousands separators", () => {
    expect(sampleProblem("a".repeat(12345), "", "this relationship")).toBe(sampleTooLong("this relationship", 12345));
    expect(sampleTooLong("this relationship", 12345)).toContain("(yours is 12,345)");
  });

  it("accepts a long text equal to the stored one, however long: only a new or changed text is refused", () => {
    const stored = "s".repeat(5000);
    expect(sampleProblem(stored, stored, "this relationship")).toBeNull();
    expect(sampleProblem(`${stored}x`, stored, "this relationship")).not.toBeNull();
    expect(sampleProblem("s".repeat(4999), stored, "this relationship")).not.toBeNull();
    expect(sampleProblem("short", stored, "this relationship")).toBeNull();
  });

  it("compares after cleaning: blank lines around the text do not count, and do not make it differ", () => {
    // A relationship's or stage's sample is trimmed (leading blank lines and trailing white space), a flow step's only of line breaks at its ends.
    expect(sampleProblem(`\n\n${"a".repeat(1000)}\n\n  `, "", "this relationship")).toBeNull();
    expect(sampleProblem(`\n\n${"a".repeat(1001)}\n\n`, "", "this relationship")).toBe(sampleTooLong("this relationship", 1001));
    expect(trimSample(`\n\n${"a".repeat(1000)}\n\n  `).length).toBe(1000);
    expect(sampleProblem(`\n${"a".repeat(1000)}\n`, "", "step 1", trimNewlines)).toBeNull();
    const stored = "q".repeat(2000);
    expect(sampleProblem(`${stored}\n\n`, stored, "this relationship")).toBeNull();
    expect(sampleProblem(`\n${stored}\n`, stored, "step 1", trimNewlines)).toBeNull();
  });

  it("counts the length that is sent, not what is shown: inner line breaks count", () => {
    expect(sampleProblem(`${"a\n".repeat(500)}b`, "", "this relationship")).toBe(sampleTooLong("this relationship", 1001));
  });

  it("defaults to the relationship's and stage's cleaning", () => {
    expect(sampleProblem(`${"a".repeat(1000)}   `, "", "this relationship")).toBeNull();
  });

  it("an empty text is never a problem", () => {
    expect(sampleProblem("", "x".repeat(3000), "this relationship")).toBeNull();
    expect(sampleProblem("", "", "this relationship")).toBeNull();
  });
});
