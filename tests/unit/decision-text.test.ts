/** The rules and words of a decision's page (REC-04): what a status can become, what somebody else changed while a part was open, what stands there then, and what a commit did to the decision. */

import { beforeAll, describe, expect, it } from "vitest";
import { applyInput, blankDecision, syncSupersedes } from "../../src/core/decisions.js";
import {
  DECISION_KIND_INFO,
  DECISION_KINDS,
  DECISION_STATUSES,
  type Decision,
  type DecisionAlternative,
  type DecisionCommit,
  type DecisionStatus,
  type DecisionTrigger,
} from "../../src/shared/types.js";

type Named = Pick<DecisionAlternative, "name" | "wouldChooseIf">;
// The page's file, which the type check of the tests cannot follow (its imports have no ".js").
let DECISION_PARTS: Record<string, { what: string; add?: string }>;
let COMMITS_FIRST: number;
let partWhat: (part: string, d: Pick<Decision, "kind">) => string;
let nextStatuses: (d: Pick<Decision, "status" | "supersededBy">) => DecisionStatus[];
let willReplace: (d: Pick<Decision, "status" | "supersedes">, all: readonly Pick<Decision, "id" | "status">[]) => string[];
let looksSecret: (body: unknown) => boolean;
let changedMeanwhile: (opened: Decision, now: Decision, sent: object) => (keyof Decision)[];
let standsThere: (d: Decision, fields: readonly (keyof Decision)[], name: (id: string) => string) => string[];
let conditionTriggers: (alternatives: readonly Named[], triggers: readonly DecisionTrigger[]) => DecisionTrigger[];
let renamedIn: (triggers: readonly DecisionTrigger[], names: ReadonlyMap<string, string>) => DecisionTrigger[];
let conditionLines: (text: string) => string[];
let commitWords: (c: Pick<DecisionCommit, "status" | "was" | "added" | "fields">) => string;
beforeAll(async () => {
  const file = "../../ui/src/common/decisionText.js";
  ({ DECISION_PARTS, COMMITS_FIRST, partWhat, nextStatuses, willReplace, looksSecret, changedMeanwhile, standsThere, conditionTriggers, renamedIn, conditionLines, commitWords } = await import(file));
});

const decision = (over: Partial<Decision> = {}): Decision => ({
  ...blankDecision("0004", "0004-use-a-queue.md", "Use a queue", "choice", "2026-12-01"),
  context: "Calls time out",
  alternatives: [
    { name: "Direct calls", whyNot: "They wait", wouldChooseIf: ["The load is low", "One team"], notes: "" },
    { name: "A table", whyNot: "", wouldChooseIf: [], notes: "" },
  ],
  triggers: [{ text: "The load is low", met: false, alternative: "Direct calls" }],
  links: [{ title: "Trial", kind: "web", target: "https://example.com/trial", note: "" }],
  affects: ["api", "queue"],
  deciders: ["Ana", "Bo"],
  impacts: ["Scalability:+1"],
  ...over,
});

describe("what somebody else changed meanwhile", () => {
  /** Another value for every field that a person can send. */
  const OTHER = {
    title: "Another title",
    status: "accepted",
    kind: "policy",
    date: "2026-12-02",
    deciders: ["Ana"],
    affects: ["api"],
    supersedes: ["0002"],
    tags: ["x"],
    reviewBy: "2027-01-01",
    decideBy: "2027-01-01",
    expires: "2027-01-01",
    appliesTo: "All",
    context: "Another",
    decision: "Another",
    alternatives: [{ name: "Direct calls", whyNot: "They wait", wouldChooseIf: ["The load is low"], notes: "" }],
    consequences: "Another",
    compliance: "Another",
    links: [{ title: "Trial", kind: "web", target: "https://example.com/trial", note: "Seen" }],
    assumptions: ["k-0123456789"],
    impacts: ["Scalability:-1"],
    triggers: [{ text: "The load is low", met: true, alternative: "Direct calls" }],
  } as const satisfies Partial<Record<keyof Decision, unknown>>;

  it("is each field that is sent and stands there in other words now, one by one", () => {
    const opened = decision();
    for (const [field, value] of Object.entries(OTHER)) {
      const now = { ...opened, [field]: value } as Decision;
      expect(changedMeanwhile(opened, now, { [field]: "mine" }), field).toEqual([field]);
      expect(changedMeanwhile(opened, structuredClone(opened), { [field]: "mine" }), `${field}, the same`).toEqual([]);
      // Another field was changed: both stay without a question.
      expect(changedMeanwhile(opened, now, { [field === "title" ? "context" : "title"]: "mine" }), `${field}, not sent`).toEqual([]);
    }
  });

  it("is every field that a save can send, but for the attachments, which are sent as a change", () => {
    // What the server takes: the fields that applyInput reads.
    const taken = new Set<string>();
    applyInput(decision(), new Proxy({}, { get: (_t, k) => (taken.add(String(k)), undefined) }));
    expect(Object.keys(OTHER).sort()).toEqual([...taken].filter((k) => k !== "attachments").sort());
    const file = { local: "/tmp/a.txt", name: "a.txt", by: "Bo", at: "2026-12-01T10:00:00.000Z" };
    expect(changedMeanwhile(decision(), decision({ attachments: [file] }), { attachments: { add: [] } })).toEqual([]);
  });

  it("is not what the server set beside it: who replaces it, who proposed it, what the checklist says", () => {
    const opened = decision();
    const now = decision({ supersededBy: ["0009"], proposedBy: "Bo", assumptionsWrong: ["k-0123456789"], metaNotes: [{ after: null, text: "# a note" }] });
    expect(changedMeanwhile(opened, now, OTHER)).toEqual([]);
    // But a status that the server set is another one to whoever sends a status.
    const older = decision({ status: "accepted" });
    const all = [older, { ...decision({ status: "accepted", supersedes: ["0004"] }), id: "0009", file: "0009-x.md" }];
    const before = structuredClone(older);
    syncSupersedes(all);
    expect(older.status).toBe("superseded");
    expect(changedMeanwhile(before, older, { status: "deprecated" })).toEqual(["status"]);
    expect(changedMeanwhile(before, older, { context: "mine" })).toEqual([]);
  });

  it("the order of a list counts, and a line of impacts that is no list any more", () => {
    const opened = decision();
    for (const field of ["deciders", "affects", "alternatives"] as const) {
      const now = { ...opened, [field]: [...opened[field]].reverse() } as Decision;
      expect(changedMeanwhile(opened, now, { [field]: [] }), field).toEqual([field]);
    }
    const raw = decision({ impacts: [], impactsRaw: "Faster" });
    expect(changedMeanwhile(decision({ impacts: [] }), raw, { impacts: [] })).toEqual(["impactsRaw"]);
    expect(changedMeanwhile(opened, raw, { impacts: [] })).toEqual(["impacts", "impactsRaw"]);
    expect(changedMeanwhile(raw, structuredClone(raw), { impacts: [] })).toEqual([]);
  });

  it("several at once are all named", () => {
    const now = decision({ kind: "deferred", decideBy: "2027-01-01", context: "Not sent" });
    expect(changedMeanwhile(decision(), now, { kind: "policy", decideBy: "" })).toEqual(["kind", "decideBy"]);
  });
});

describe("what stands there now, before a person saves over it", () => {
  const name = (id: string): string => ({ api: "The API", "k-0123456789": "One team stays" })[id] ?? id;
  const lines = (d: Partial<Decision>, ...fields: (keyof Decision)[]) => standsThere(decision(d), fields, name);

  it("in words: names in place of IDs, a line for each alternative, trigger and link", () => {
    expect(lines({ status: "rejected" }, "status")).toEqual(["Rejected"]);
    expect(lines({}, "context")).toEqual(["Calls time out"]);
    expect(lines({}, "deciders")).toEqual(["Ana, Bo"]);
    expect(lines({}, "affects")).toEqual(["The API, queue"]);
    expect(lines({ assumptions: ["k-0123456789", "k-gone"] }, "assumptions")).toEqual(["One team stays, k-gone"]);
    expect(lines({ supersedes: ["0002", "0003"] }, "supersedes")).toEqual(["0002, 0003"]);
    expect(lines({}, "alternatives")).toEqual(["Direct calls; They wait; The load is low; One team", "A table"]);
    expect(lines({ triggers: [...decision().triggers, { text: "Two teams", met: true, alternative: "" }] }, "triggers")).toEqual(["The load is low", "Two teams (happened)"]);
    expect(lines({}, "links")).toEqual(["Trial: https://example.com/trial"]);
    expect(lines({}, "impacts")).toEqual([expect.stringContaining("Scalability")]);
    expect(lines({ impacts: [], impactsRaw: "Faster" }, "impacts", "impactsRaw")).toEqual(["Faster"]);
    expect(lines({ reviewBy: "2027-02-01", decideBy: "2027-01-01" }, "decideBy", "reviewBy")).toEqual(["2027-01-01", "2027-02-01"]);
  });

  it("a kind is named as the page names it", () => {
    for (const kind of DECISION_KINDS) expect(lines({ kind }, "kind")).toEqual([DECISION_KIND_INFO[kind].label]);
  });

  it("nothing, when it was taken away", () => {
    for (const [d, field] of [
      [{ context: "  " }, "context"],
      [{ affects: [] }, "affects"],
      [{ alternatives: [] }, "alternatives"],
      [{ links: [] }, "links"],
      [{ triggers: [] }, "triggers"],
      [{ impacts: [] }, "impacts"],
      [{ reviewBy: "" }, "reviewBy"],
    ] as [Partial<Decision>, keyof Decision][])
      expect(lines(d, field), field).toEqual(["Nothing"]);
    // Beside a field that holds something, the empty one says nothing.
    expect(lines({ kind: "policy", appliesTo: "" }, "appliesTo", "context")).toEqual(["Calls time out"]);
  });

  it("the notes of an alternative too: they can be all that changed", () => {
    const [first, ...rest] = decision().alternatives;
    expect(lines({ alternatives: [{ ...first!, notes: "Tried in spring" }, ...rest] }, "alternatives").join()).toContain("Tried in spring");
  });
});

describe("what a status can become", () => {
  it("each other one, for a proposed decision Accepted and Rejected first", () => {
    for (const status of DECISION_STATUSES) {
      const next = nextStatuses({ status, supersededBy: [] });
      expect([...next, status].sort(), status).toEqual([...DECISION_STATUSES].sort());
    }
    expect(nextStatuses({ status: "proposed", supersededBy: [] }).slice(0, 2)).toEqual(["accepted", "rejected"]);
  });

  it("nothing while an accepted decision replaces it", () => {
    for (const status of DECISION_STATUSES) expect(nextStatuses({ status, supersededBy: ["0009"] })).toEqual([]);
  });

  it("accepting marks those that it replaces, but for those that are superseded or gone; an accepted one marks no more", () => {
    const all = (["accepted", "superseded", "proposed", "rejected"] as DecisionStatus[]).map((status, i) => ({ id: `000${i + 1}`, status }));
    const supersedes = ["0001", "0002", "0003", "0004", "0099"];
    expect(willReplace({ status: "proposed", supersedes }, all)).toEqual(["0001", "0003", "0004"]);
    expect(willReplace({ status: "rejected", supersedes }, all)).toEqual(["0001", "0003", "0004"]);
    expect(willReplace({ status: "accepted", supersedes }, all)).toEqual([]);
    expect(willReplace({ status: "proposed", supersedes: [] }, all)).toEqual([]);
  });

  it("the page says of accepting what the server does then", () => {
    const old = [decision({ status: "accepted" }), { ...decision({ status: "proposed" }), id: "0005" }, { ...decision({ status: "superseded" }), id: "0006" }];
    const mine = { ...decision({ supersedes: ["0004", "0005", "0006"] }), id: "0009" };
    const said = willReplace(mine, old);
    const all = [...old, { ...mine, status: "accepted" as const }];
    syncSupersedes(all);
    expect(all.filter((d, i) => i < 3 && d.status === "superseded" && old[i]!.id !== "0006").map((d) => d.id)).toEqual(said);
  });
});

describe("what a commit did to the decision", () => {
  it("in short words", () => {
    expect(commitWords({ added: true, status: "proposed" })).toBe("Added as Proposed");
    expect(commitWords({ added: true })).toBe("Added");
    expect(commitWords({ status: "accepted", was: "proposed" })).toBe("Accepted");
    expect(commitWords({ status: "accepted", was: "proposed", fields: ["Context", "Links"] })).toBe("Accepted; context and links changed");
    expect(commitWords({ status: "accepted", fields: ["Context"] })).toBe("Context changed");
    expect(commitWords({ status: "accepted", fields: ["Decided by", "Links", "Tags", "Title", "Date"] })).toBe("Who decides, links, tags and 2 more changed");
    // For a role that does not see everything there are no fields, and for a file that cannot be read no status.
    expect(commitWords({ status: "accepted" })).toBe("Changed");
    expect(commitWords({})).toBe("Changed");
    expect(COMMITS_FIRST).toBe(5);
  });
});

describe("the parts of a decision", () => {
  it("each have words for their buttons, of a decision that waits other ones for the decision itself", () => {
    expect(Object.keys(DECISION_PARTS)).toHaveLength(21);
    const what = Object.keys(DECISION_PARTS).map((p) => partWhat(p, { kind: "choice" }));
    expect(new Set(what).size).toBe(21);
    expect(partWhat("decision", { kind: "choice" })).toBe("the decision");
    expect(partWhat("decision", { kind: "deferred" })).toBe("where it stands");
  });

  it("a trigger follows the new name of its alternative, and each condition is watched once", () => {
    const d = decision();
    expect(renamedIn(d.triggers, new Map([["Direct calls", "Calls"]]))).toEqual([{ text: "The load is low", met: false, alternative: "Calls" }]);
    expect(renamedIn(d.triggers, new Map([["A table", "Rows"]]))).toEqual(d.triggers);
    expect(conditionTriggers(d.alternatives, d.triggers)).toEqual([{ text: "One team", met: false, alternative: "Direct calls" }]);
    expect(
      conditionTriggers(
        [
          { name: "A", wouldChooseIf: ["x", "x"] },
          { name: "B", wouldChooseIf: ["x"] },
        ],
        [],
      ),
    ).toEqual([{ text: "x", met: false, alternative: "A" }]);
    expect(conditionLines(" one \n\n  \ntwo")).toEqual(["one", "two"]);
  });

  it("a text that looks like a password or a key is told, wherever it stands", () => {
    for (const text of ["password: hunter2hunter2", "the API-key = abcdef123456", "ghp_" + "a1B2c3D4e5F6g7H8", "-----BEGIN RSA " + "PRIVATE KEY-----"]) {
      expect(looksSecret({ context: text }), text).toBe(true);
      expect(looksSecret({ alternatives: [{ name: "x", whyNot: text }] }), text).toBe(true);
    }
    for (const text of ["We need a token for each call", "The key: small steps", "passwords are hashed"]) expect(looksSecret({ context: text }), text).toBe(false);
  });
});
