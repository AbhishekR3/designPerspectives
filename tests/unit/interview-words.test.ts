/** Words of the guided import that the page and dp scan --plan share (COD-17, src/shared/interviewWords.ts): what an answer is about when its question is gone, for every kind of question, never the ID of a card; and what is left of a level, never a bare number. */

import { describe, expect, it } from "vitest";
import { analysisTable } from "../../src/import/importStatus.js";
import { STANDING } from "../../src/import/interviewBank.js";
import { bmoIds, cardIds, familyOf, fileKey, rowKey, type FamilyKey } from "../../src/import/interviewFamilies.js";
import { cardWords, droppedWords, leftWords } from "../../src/shared/interviewWords.js";
import { SCAN_ECOSYSTEMS, type Analysis } from "../../src/shared/types.js";

/** A card ID of every family, and what it is about. The type asks for each: a new family has to say its words here. */
const SAYS: Readonly<Record<FamilyKey, readonly (readonly [id: string, words: string])[]>> = {
  "about:name": [["about:name", "name of the system"]],
  "about:purpose": [["about:purpose", "what the system is for"]],
  "about:users": [["about:users", "who uses the system"]],
  "about:repos": [["about:repos", "repositories of the system"]],
  "about:own-system": [["about:own-system", "which system this code belongs to"]],
  "about:runtime": [["about:runtime", "where the system runs"]],
  "about:depth": [["about:depth", "how much detail you want"]],
  "about:owner": [["about:owner", "owner of the system"]],
  "about:glossary": [["about:glossary", "words of the project"]],
  "about:audience": [["about:audience", "who reads the diagrams"]],
  "about:material": [["about:material", "documents about the system"]],
  "about:closed": [["about:closed", "files dp must not open"]],
  "about:folders": [["about:folders", "folders that were left out"]],
  "about:exclude": [["about:exclude", "folders to leave out"]],
  "c1:system": [[cardIds.system("Stripe"), "system Stripe"]],
  "c1:host": [[cardIds.host("api.acme.com:8443"), "address api.acme.com:8443"]],
  "c1:var": [[cardIds.variable("FRAUD_URL"), "setting FRAUD_URL"]],
  "c1:deps": [
    [cardIds.packages("*"), "packages of the whole repository"],
    [cardIds.packages("."), "packages of the top folder"],
    [cardIds.packages("services/api"), "packages of folder services/api"],
  ],
  "c1:dep": [
    [cardIds.package("npm", "left-pad"), "npm package left-pad"],
    [cardIds.package("npm", "@acme/lib"), "npm package @acme/lib"],
    [cardIds.package("maven", "com.harbourdata:tide-api-client"), "Maven package com.harbourdata:tide-api-client"],
    [cardIds.package("nuget", "Acme.Billing"), ".NET package Acme.Billing"],
  ],
  "c1:webhook": [[cardIds.webhook("/webhooks/:id"), "address /webhooks/:id in the code"]],
  "c1:callers": [["c1:callers", "systems that call it"]],
  "c1:person": [
    [cardIds.person("customers"), "users: customers"],
    [cardIds.person("new:Night porter"), "users: Night porter"],
  ],
  "c1:~line": [
    [cardIds.line(cardIds.system("Stripe")), "line with system Stripe"],
    [cardIds.line(cardIds.package("npm", "left-pad")), "line with npm package left-pad"],
  ],
  "c2:shared": [
    [cardIds.shared("app"), "parts with the same code: folder app"],
    [cardIds.shared("image:registry.acme.com/app"), "parts with the same code: image registry.acme.com/app"],
  ],
  "c2:part": [[cardIds.part("order-service"), "part order-service"]],
  "c2:root": [[cardIds.root, "what the code in the top folder is"]],
  "c2:folder": [
    [cardIds.folder("web/kit"), "folder web/kit"],
    [cardIds.folder("."), "the top folder"],
  ],
  "c2:line": [
    [cardIds.partLine("api", "db"), "line from part api to part db"],
    [cardIds.partLine("api", "system:Stripe"), "line from part api to Stripe"],
    [cardIds.partLine("folder:ui", "el:order-service"), "line from folder ui to order-service"],
    [cardIds.partLine(rowKey("ask:elsewhere", "Night job"), "from:Redis"), "line from night-job to part Redis"],
    [cardIds.partLine("ask:root", "system:Stripe"), "line from the code in the top folder to Stripe"],
  ],
  "c2:from": [[cardIds.from("Redis"), "part Redis"]],
  "c2:uses": [[cardIds.uses("staff-member"), "parts that staff-member uses"]],
  "c2:touch": [[cardIds.touch("stripe"), "parts that talk to stripe"]],
  "c3:choose": [[cardIds.choose, "containers to look inside"]],
  "c3:layers": [
    [cardIds.layers("src"), "layers in folder src"],
    [cardIds.layers("."), "layers in the top folder"],
  ],
  "c3:part": [
    [cardIds.component("api/orders"), "folder api/orders"],
    [cardIds.component("api/a:b"), "folder api/a:b"],
    [cardIds.component("src/a~line"), "folder src/a~line"],
  ],
  "c3:line": [
    [cardIds.componentLine("api/orders", "api/billing"), "line from folder api/orders to folder api/billing"],
    [cardIds.componentLine("layers:src", "el:billing"), "line from layers in folder src to billing"],
    [cardIds.componentLine(rowKey("layers:src", "Orders"), "src/x"), "line from orders to folder src/x"],
    [cardIds.componentLine(fileKey("ask:app:files", "src/pay.ts"), "src/x"), "line from src/pay.ts to folder src/x"],
  ],
  "c3:~files": [
    [cardIds.files("c3:api/orders"), "files to open first in folder api/orders"],
    [cardIds.files(cardIds.element("billing")), "files to open first in billing"],
  ],
  "~owner": [[cardIds.owner("c2:api"), "owner of part api"]],
  "~about": [
    [cardIds.about("c1:host:api.acme.com"), "description of address api.acme.com"],
    [cardIds.about(rowKey("c3:ask:app:missing", "Reader")), "description of reader"],
    [cardIds.about(rowKey("c3:layers:src", "Orders")), "description of orders"],
    [cardIds.about(cardIds.root), "description of the code in the top folder"],
  ],
  "~label": [[cardIds.label("api--db"), "what passes along a line"]],
  standing: [
    [cardIds.standing("c1", "outside"), "question about C1"],
    [cardIds.standing("c2", "calls"), "question about C2"],
    [cardIds.standing("c3", "entry", "booking"), "question about the parts of booking"],
  ],
  "bmo:object": [
    [bmoIds.object("c1", "Partner bank"), "BMO: partner-bank"],
    [bmoIds.object("c3:shop:api", "Склад"), "BMO: склад"],
  ],
  "bmo:line": [
    [bmoIds.line("c2", "api", "Audit log"), "BMO: the line from api to audit-log"],
    [bmoIds.line("c1", "own", "Partner bank"), "BMO: the line from the system to partner-bank"],
  ],
  "check:": [[bmoIds.check("i-7"), "a question from BMO"]],
};

/** What only an ID has: the level or the kind in front, and the marks between its pieces. */
const RAW = /(^|\s)(c[123]|about|el|rel|card|ask|dep|var|host|system|bmo|check|object):|#|~(owner|about|files|label)/;

describe("what an answer without a question is about", () => {
  it.each(Object.entries(SAYS))("%s is said in words, never as an ID", (key, list) => {
    expect(list.length).toBeGreaterThan(0);
    for (const [id, words] of list) {
      expect([id, familyOf(id)?.family.key]).toEqual([id, key]);
      expect(cardWords(id)).toBe(words);
      expect(words).not.toMatch(RAW);
    }
  });

  it("has a word for the packages of every kind of build file, and for every standing question", () => {
    for (const e of SCAN_ECOSYSTEMS) expect(cardWords(cardIds.package(e, "x"))).toMatch(/ package x$/);
    for (const level of ["c1", "c2", "c3"] as const) for (const q of STANDING[level]) expect(cardWords(cardIds.standing(level, q.key, "app"))).toMatch(/^question about /);
  });

  it("keeps a name whole that has the marks of an ID in it", () => {
    expect(cardWords(cardIds.layers("lib#one"))).toBe("layers in folder lib#one");
    expect(cardWords(cardIds.about(rowKey(cardIds.layers("lib#one"), "Orders")))).toBe("description of orders");
    expect(cardWords(cardIds.folder("a > b"))).toBe("folder a > b");
    expect(cardWords(cardIds.system("A > B: ~line#1"))).toBe("system A > B: ~line#1");
    expect(cardWords(cardIds.partLine("api", "system:A > B"))).toBe("line from part api to A > B");
  });

  it("says so of an ID it does not know", () => {
    for (const id of ["", "c1:", "c1:x", "c1:new:thing", "c2:new:thing", "about:weather", "about:constructor", "bmo:1", "bmo:c2:line:api", "check:", "c2:line:api"])
      expect(cardWords(id), id).toBe("something dp does not know any more");
  });
});

describe("an entry under Answers without a question", () => {
  const say = (id: string, ...also: string[]) => droppedWords(also.length ? { id, also } : { id });

  it("one answer reads as before", () => {
    for (const id of Object.values(SAYS).flatMap((list) => list.map(([x]) => x))) expect(say(id)).toBe(cardWords(id));
  });

  it("several about one thing name the thing once, and what was said of it", () => {
    const stripe = cardIds.system("Stripe");
    expect(say(stripe, cardIds.line(stripe))).toBe("system Stripe, with its line");
    expect(say(stripe, cardIds.about(stripe), cardIds.line(stripe))).toBe("system Stripe, with its description and its line");
    const orders = cardIds.component("api/orders");
    expect(say(orders, cardIds.about(orders), cardIds.files(orders), cardIds.owner(orders))).toBe("folder api/orders, with its description, its files to open first and its owner");
  });

  it("and so they do when the answer about the thing itself is not among them", () => {
    const api = cardIds.part("api");
    expect(say(cardIds.about(api), cardIds.owner(api))).toBe("part api: its description and its owner");
    const billing = cardIds.element("billing");
    expect(say(cardIds.about(billing), cardIds.files(billing))).toBe("billing: its description and its files to open first");
    expect(say(cardIds.about(cardIds.root), cardIds.owner(cardIds.root))).toBe("the code in the top folder: its description and its owner");
  });

  it("the questions about the parts of a container that is gone are named after it", () => {
    const missing = cardIds.standing("c3", "missing", "booking");
    expect(say(cardIds.standing("c3", "entry", "booking"), missing, cardIds.about(rowKey(missing, "Server")))).toBe("questions about the parts of booking");
    expect(say(cardIds.about(rowKey(missing, "Server")), cardIds.about(rowKey(missing, "Worker")))).toBe("questions about the parts of booking");
  });
});

describe("what is left of a level", () => {
  const left = (undecided: number, needDescription = 0, needLabel = 0) => leftWords({ undecided, needDescription, needLabel });

  it("says what is left, and leaves out what is not", () => {
    expect(left(0)).toBe("");
    expect(left(3)).toBe("3 to decide");
    expect(left(0, 2)).toBe("2 descriptions missing");
    expect(left(0, 1, 1)).toBe("1 description missing and 1 label missing");
    expect(left(3, 2, 4)).toBe("3 to decide, 2 descriptions missing and 4 labels missing");
  });

  it("is in the table of dp scan --plan, so that no line says all are decided and some are left", () => {
    const level = (id: string, candidates: number, undecided: number, needDescription: number) => ({
      level: id,
      candidates,
      undecided,
      decided: candidates - undecided,
      needDescription,
      needLabel: 0,
      left: undecided + needDescription,
      state: "in progress",
      inScope: true,
    });
    const table = (levels: ReturnType<typeof level>[], decided: number): string[] =>
      analysisTable({
        depth: "c3",
        levels,
        totals: { candidates: 4, decided, left: 9, effortItems: 0, tokens: 0, passes: 0, intakeUnanswered: [], unmappedFiles: 0 },
        recommendation: { mode: "one-go", rules: [] },
        cannotSee: [],
        broken: [],
      } as unknown as Analysis).split("\n");
    const open = table([level("c1", 4, 0, 2), level("c2", 0, 0, 0)], 4);
    expect(open.slice(0, 4)).toEqual([
      "Level  Candidates  Decided  Left                    State",
      "-----  ----------  -------  ----------------------  -----------",
      "C1              4        4  2 descriptions missing  in progress",
      "C2              0        0  nothing                 in progress",
    ]);
    expect(open[5]).toBe("Total (C1 to C3 within the depth C3, with the intake questions): 4 candidates, 4 decided, 2 descriptions missing");
    expect(table([level("c1", 4, 0, 0)], 4)[4]).toMatch(/: 4 candidates, 4 decided, nothing left$/);
    expect(table([level("c1", 4, 1, 0)], 3)[4]).toMatch(/: 4 candidates, 3 decided, 1 to decide$/);
  });
});
