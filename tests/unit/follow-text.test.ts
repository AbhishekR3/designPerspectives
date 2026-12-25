/** Whether an accepted decision is followed, in words (Wave 11, ui/src/common/followText.ts): what dp's rules say in each state, the note of a rule the project has not on, adding a rule to the Compliance text, and the part of the design BMO is asked about. */

import { describe, expect, it } from "vitest";
import { COMPLIANCE_RULES } from "../../src/shared/compliance.js";
import { BMO_REVIEW_LIMITS, type DesignReviewCheck, type DesignReviewCheckState, type Finding } from "../../src/shared/types.js";
import { followedText, followScope, isViolated, namedRuleNote, namedRules, NO_RULE, VIOLATED, withRule } from "../../ui/src/common/followText.js";

const check = (state: DesignReviewCheckState, acknowledged: boolean[] = [], more = 0): DesignReviewCheck => ({
  state,
  findings: acknowledged.map((a) => ({ acknowledged: a }) as unknown as Finding),
  more,
  reasons: [],
  rules: [],
});

describe("what dp says about a decision", () => {
  it("possibly violated, with the number of findings and how many are acknowledged", () => {
    expect(followedText(check("found", [false]))).toBe("Possibly violated: dp found 1 finding.");
    expect(followedText(check("found", [false, true], 3))).toBe("Possibly violated: dp found 5 findings, 1 of them acknowledged.");
  });

  it("acknowledged findings only are no violation", () => {
    expect(followedText(check("acknowledged", [true]))).toBe("What dp found here is acknowledged.");
  });

  it("finding nothing is no proof", () => {
    expect(followedText(check("clear"))).toBe("dp's checks found nothing, which does not prove that the decision is followed.");
  });

  it("what dp did not check is not said to hold", () => {
    expect(followedText(check("not-checked"))).toBe("Not checked: dp could not check everything here.");
    expect(followedText(check("switched-off"))).toBe("Not checked: a rule it names is switched off in this project.");
    expect(followedText(check("none"))).toBe("dp has no check for this.");
    expect(NO_RULE).toBe("It names no rule, so dp cannot check it.");
  });

  it("only an open finding marks the decision in the list", () => {
    expect(isViolated(check("found", [false]))).toBe(true);
    expect((["acknowledged", "clear", "not-checked", "switched-off", "none", "gone"] as const).map((s) => isViolated(check(s)))).not.toContain(true);
    expect(isViolated(undefined)).toBe(false);
    expect(VIOLATED).toBe("Possibly violated");
  });

  it("says of a rule that the project has not on whether it ran", () => {
    expect(namedRuleNote("Loop", "on")).toBeNull();
    expect(namedRuleNote("Loop", "review-only")).toBe("“Loop” is off in this project. It ran for this decision only.");
    expect(namedRuleNote("Loop", "switched-off")).toBe("“Loop” is switched off in this project, so it did not run.");
  });
});

describe("Add a rule", () => {
  it("puts the rule on its own line at the end, and dp reads it back, for every rule offered", () => {
    expect(withRule("", "structure/cycle")).toMatch(/^`structure\/cycle` \(.+\)$/);
    expect(withRule("We check it.\n\n", "people").split("\n")).toEqual(["We check it.", expect.stringMatching(/^`people` \(/)]);
    for (const rule of COMPLIANCE_RULES) expect(namedRules(withRule("We check it.", rule)), rule).toContain(rule);
  });
});

describe("what BMO looks at for one decision", () => {
  const kinds: Record<string, string> = { shop: "softwareSystem", web: "container", cart: "component", ana: "person" };
  const scope = (...affects: string[]) =>
    followScope(
      affects,
      (id) => kinds[id],
      (id) => id.startsWith("line"),
    );

  it("the one system, container or component it names, also when another thing it names is gone", () => {
    for (const id of ["shop", "web", "cart"]) expect(scope(id)).toEqual({ element: id });
    expect(scope("gone", "web")).toEqual({ element: "web" });
  });

  it("else the things it names: a person, a line, several of them, up to the limit", () => {
    expect(scope("ana")).toEqual({ refs: ["ana"] });
    expect(scope("line1")).toEqual({ refs: ["line1"] });
    expect(scope("web", "gone", "line1")).toEqual({ refs: ["web", "line1"] });
    const many = Array.from({ length: BMO_REVIEW_LIMITS.refs + 1 }, (_, i) => `line${i}`);
    expect(scope(...many)).toBeNull();
    expect(scope(...many.slice(1))).toEqual({ refs: many.slice(1) });
  });

  it("nothing when it names nothing that is there: the person chooses", () => {
    expect(scope()).toBeNull();
    expect(scope("gone")).toBeNull();
  });
});
