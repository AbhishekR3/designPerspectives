/** Who sees a thing, in words (SEC-08): the three states of the one symbol, worked out from what the server says, and the blocks of BMO's prompt in plain words. */

import { describe, expect, it } from "vitest";
import { BLOCK_ORDER } from "../../src/assistant/prompts.js";
import { PRESETS } from "../../src/shared/permissions.js";
import { BLOCK_WORDS, blockRows } from "../../ui/src/common/bmoBlocksText.js";
import { NEEDS_WHOLE } from "../../src/shared/hidingWords.js";
import { catalogNone, elementSeen, lineSeen, listSeen, SEEN_BY_ANYONE, SEEN_BY_YOU, seenAs, seenBySome, settingsNeed, shownByDelete } from "../../ui/src/common/visibilityText.js";

const audience = {
  roles: [
    { id: "architect", name: "Architect" },
    { id: "engineer", name: "Engineer" },
    { id: "partner", name: "Partner" },
  ],
  hidden: { payments: ["partner"], ledger: ["partner", "engineer"], reports: ["engineer"] },
};

describe("who sees an element or a line", () => {
  it("names the roles that see it, and says nothing where everyone does", () => {
    expect(elementSeen({ audience }, "payments")).toEqual({ state: "some", words: "Only some roles can see this: Architect, Engineer" });
    expect(elementSeen({ audience }, "ledger")!.words).toBe("Only some roles can see this: Architect");
    expect(elementSeen({ audience }, "web")).toBeNull();
  });

  it("says nothing without the server's word (sign-in off, no list, or a person with a list of their own)", () => {
    expect(elementSeen({}, "payments")).toBeNull();
    expect(lineSeen({}, { id: "line", sourceId: "web", destinationId: "payments" })).toBeNull();
  });

  it("is not misled by an ID that names something of every object", () => {
    expect(elementSeen({ audience }, "constructor")).toBeNull();
    expect(elementSeen({ audience }, "toString")).toBeNull();
  });

  it("counts a role that misses either end of a line", () => {
    expect(lineSeen({ audience }, { id: "line", sourceId: "web", destinationId: "payments" })!.words).toBe("Only some roles can see this: Architect, Engineer");
    expect(lineSeen({ audience }, { id: "line", sourceId: "reports", destinationId: "payments" })!.words).toBe("Only some roles can see this: Architect");
    expect(lineSeen({ audience }, { id: "line", sourceId: "web", destinationId: "mail" })).toBeNull();
    // One that a draft moved away from what main hides: the server names the line itself.
    expect(lineSeen({ audience: { ...audience, hidden: { ...audience.hidden, line: ["partner"] } } }, { id: "line", sourceId: "web", destinationId: "mail" })!.words).toBe(
      "Only some roles can see this: Architect, Engineer",
    );
  });
});

describe("the question before a delete", () => {
  const elements = Object.entries({ shop: null, api: "shop", payments: "api", web: "shop", ledger: null }).map(([id, parentId]) => ({ id, parentId }));

  it("says that what was about a hidden part shows again, for the part, what holds it and one of several", () => {
    const words = " A role that cannot see all of this will then see what was about it, such as a decision.";
    for (const ids of [["payments"], ["api"], ["shop"], ["web", "ledger"]]) expect(shownByDelete({ audience, elements }, ids), String(ids)).toBe(words);
  });

  it("says nothing of a part that everyone sees, or without the server's word", () => {
    expect(shownByDelete({ audience, elements }, ["web"])).toBe("");
    expect(shownByDelete({ elements }, ["payments"])).toBe("");
  });
});

describe("a page for a person who sees a part only", () => {
  it("names the permission that is missing, and never one that would not help them", () => {
    expect(settingsNeed("the BMO settings", false)).toBe("You cannot change the BMO settings: someone who may change BMO's settings can.");
    expect(settingsNeed("this list", false)).toBe("You cannot change this list: someone who may change BMO's settings can.");
    for (const what of ["the BMO settings", "this list"]) expect(settingsNeed(what, true)).toBe(NEEDS_WHOLE);
  });

  it("the shared catalog never says that there is none of something", () => {
    expect(catalogNone(false).projects).toBe("No project yet");
    expect(catalogNone(false).elements).toMatch(/^The catalog is empty\./);
    expect(Object.values(catalogNone(true))).toEqual(["No project that you can see", "No shared element that you can see.", "No data that you can see."]);
  });
});

describe("the words", () => {
  it("has one sentence for each state", () => {
    expect(SEEN_BY_ANYONE.words).toBe("Everyone who can open this project can see this");
    expect(SEEN_BY_YOU.words).toBe("Only you can see this");
    expect(seenBySome([]).words).toBe("No role that opens this project can see this");
    expect(seenAs("anyone")).toBe(SEEN_BY_ANYONE);
    expect(seenAs("you")).toBe(SEEN_BY_YOU);
    expect(seenAs("some")).toEqual({ state: "some", words: "Only some roles can see all of this" });
  });
});

describe("who sees what a role's list hides", () => {
  const [architect, engineer, viewer] = PRESETS;
  it("names the roles that have no list: whether another one with a list sees it depends on the model, not on its words", () => {
    const partner = { ...viewer!, id: "partner", name: "Partner", cannotSee: ["Team: Payments", "Internal"] };
    // The value alone hides the same elements, and any other entry may.
    const guest = { ...viewer!, id: "guest", name: "Guest", cannotSee: ["payments"] };
    const buyer = { ...viewer!, id: "buyer", name: "Buyer", cannotSee: ["Outside"] };
    const closed = { ...viewer!, id: "closed", name: "Closed", permissions: [] };
    expect(listSeen([architect!, engineer!, partner, guest, buyer, closed], partner)).toEqual({
      state: "some",
      words: "Only some roles can see this. The roles with no list see it: Architect, Engineer",
    });
    expect(listSeen([partner, guest, closed], partner)!.words).toBe("Every role that opens this project has a list");
    expect(listSeen([architect!, partner], architect!)).toBeNull();
  });
});

describe("what BMO's prompt holds", () => {
  it("has plain words for every block a prompt can have, each its own", () => {
    for (const name of BLOCK_ORDER) expect(BLOCK_WORDS[name], name).toBeTruthy();
    expect(new Set(Object.values(BLOCK_WORDS)).size).toBe(Object.keys(BLOCK_WORDS).length);
  });

  it("gives each block its words, its items and who sees it", () => {
    const rows = blockRows({
      blocks: [
        { name: "manifest", items: 1, tokens: 9, budget: null },
        { name: "objects", items: 3, tokens: 90, budget: null, seenBy: "some" },
        { name: "question", items: 1, tokens: 9, budget: null, seenBy: "you" },
        { name: "constructor", items: 1, tokens: 1, budget: null },
      ],
    });
    expect(rows.map((r) => [r.words, r.items, r.seen?.state ?? null])).toEqual([
      ["A list of what follows", 1, null],
      ["Parts of the model", 3, "some"],
      ["Your question", 1, "you"],
      ["constructor", 1, null],
    ]);
  });
});
