/** Wave 33b: the rules of the Import page's parts: which imports are shown, the words of a part, and the names of relationship ends. */

import { describe, expect, it } from "vitest";
import type { BmoConversationTurn } from "../../src/shared/types.js";
import { client, demoDir } from "./helpers.js";
import {
  answeredCount,
  asksToPlanAgain,
  coversWords,
  draftLabel,
  endName,
  importByAgent,
  inParts,
  isPartsOf,
  lostText,
  outdatedWords,
  partStateWords,
  partTitle,
  sendsParts,
  splitReason,
} from "../../ui/src/common/importPartsText.js";

const turn = (n: number, more: Partial<BmoConversationTurn> = {}): BmoConversationTurn => ({ n, kind: "part", state: "waiting", question: "", split: { group: 1, index: n, of: 3 }, ...more });

describe("the Import page's parts", () => {
  it("shows the imports of the level and container shown, and no chat", () => {
    const c3 = { task: "import-level" as const, about: { level: "c3" as const, container: "orders" } };
    expect(isPartsOf(c3, { task: "import-level", level: "c3", container: "orders" })).toBe(true);
    expect(isPartsOf(c3, { task: "import-level", level: "c3", container: "billing" })).toBe(false);
    expect(isPartsOf(c3, { task: "import-level", level: "c2" })).toBe(false);
    expect(isPartsOf({ task: "suggest-labels" }, { task: "suggest-labels" })).toBe(true);
    expect(isPartsOf({ task: "ask" }, { task: "suggest-labels" })).toBe(false);
  });

  it("offers to send a part only where the server takes one: not through the person's own program", () => {
    const canRun = { ok: true };
    expect(sendsParts({ canRun, backend: "direct", fake: false })).toBe(true);
    expect(sendsParts({ canRun, backend: "command", fake: false })).toBe(false);
    expect(sendsParts({ canRun, backend: "command", fake: true })).toBe(true);
    expect(sendsParts({ canRun: { ok: false }, backend: "direct", fake: false })).toBe(false);
  });

  it("names a part, its state and what the draft button does", () => {
    expect(partTitle(turn(2))).toBe("Part 2 of 3");
    expect(partStateWords(turn(1))).toBe("waiting");
    expect(partStateWords(turn(1, { problem: { kind: "too-large", at: "x" } }))).toBe("could not be answered: too long for the model");
    expect(partStateWords(turn(1, { state: "answered" }))).toBe("answered");
    expect(answeredCount([turn(1, { state: "answered" }), turn(2)])).toBe(1);
    expect(draftLabel(3, 5, false)).toBe("Make the draft from 3 of 5 parts");
    expect(draftLabel(5, 5, false)).toBe("Make the draft");
    expect(draftLabel(1, 2, true)).toBe("Make another draft from 1 of 2 parts");
  });

  it("says what a part covers, also one with nothing of the scan", () => {
    const covering = (covers: { id: string; name: string }[] | undefined, state: "waiting" | "answered" = "waiting") =>
      coversWords({ state, split: { group: 1, index: 1, of: 2, ...(covers ? { covers } : {}) } });
    expect(
      covering([
        { id: "c2:a", name: "a" },
        { id: "c2:b", name: "b" },
      ]),
    ).toBe("Covers a, b");
    expect(covering([])).toBe("Covers what belongs to nothing dP found, such as a README.");
    expect(covering([], "answered")).toBe("Covers nothing that the scan finds now. Its answer counts.");
    expect(covering(undefined)).toBeNull();
  });

  it("says which earlier part was asked again", () => {
    const turns = [
      turn(1, { state: "answered", at: "2026-01-01T00:00:03Z" }),
      turn(2, { state: "answered", at: "2026-01-01T00:00:02Z", outdated: true }),
      turn(3, { state: "answered", at: "2026-01-01T00:00:01Z" }),
    ];
    expect(outdatedWords(turns, turns[1]!)).toBe("Part 1 was asked again since. Ask this part again, or keep it.");
    expect(outdatedWords(turns, turns[0]!)).toBeNull();
    expect(outdatedWords([turns[1]!], turns[1]!)).toBe("An earlier part was asked again since. Ask this part again, or keep it.");
  });

  it("calls an end by its object, else by the candidate a part covers, else by the model", () => {
    const turns = [
      turn(1, { proposal: { objects: [{ id: "accounts-service", name: "Accounts", type: "container" }], relationships: [], questions: [], warnings: [] } }),
      turn(2, { split: { group: 1, index: 2, of: 2, covers: [{ id: "c2:payments", name: "payments" }] } }),
    ];
    expect(endName(turns, "accounts-service")).toBe("Accounts");
    expect(endName(turns, "c2:payments")).toBe("payments");
    expect(endName(turns, "api", () => "API")).toBe("API");
    expect(endName(turns, "unknown")).toBe("unknown");
  });

  it("says parts where the server says turns", () => {
    const detail = "The candidates of this part changed: plan the turns again.";
    expect(asksToPlanAgain(detail)).toBe(true);
    expect(inParts(detail)).toBe("The candidates of this part changed: plan the parts again.");
    expect(asksToPlanAgain("There is no such conversation.")).toBe(false);
    expect(splitReason({ level: "offered", units: 3, reason: "13 main files left out for size." })).toBe("13 main files left out for size");
    expect(splitReason({ level: "needed", units: 3, reason: "it does not fit in one request" })).toBe("It does not fit in one request");
  });
});

describe("an import asked of the person's own agent in the sheet", () => {
  it("is refused by the server with the name of the task, which the page does not show", async () => {
    const c = client(demoDir({ unlabelled: true }));
    for (const more of [{ task: "suggest-labels" }, { task: "describe-to-model", text: "A shop that sells books." }, { task: "import-level", level: "c2" }]) {
      const r = await c.post("/api/bmo/preview", { ...more, route: "handoff" });
      expect(r.status).toBe(422);
      const { detail } = r.json() as { detail: string };
      expect(detail).toContain(`"${more.task}"`);
      expect(importByAgent(detail)).toBe("This makes an import file. Your own coding agent or chat app gets the prompt for one from the Import page, not from this window.");
    }
    expect(importByAgent("This task makes a draft, and you may not make one here.")).toBeNull();
  });
});

describe("what a prompt leaves out for its size, in the sheet", () => {
  it("the server's words, else the reason of a split the sheet has no button for, else nothing", () => {
    expect(lostText({ lost: "16 scan facts and 38 main files" })).toBe("Not in this prompt: 16 scan facts and 38 main files, left out for size.");
    expect(lostText({ split: { level: "offered", units: 2, reason: "2 scan facts are left out." } })).toBe("2 scan facts are left out.");
    expect(lostText({})).toBeNull();
  });
});
