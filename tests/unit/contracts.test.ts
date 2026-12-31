/** The engine of contracts (Wave 13): what each one who uses a contract is told of it, by its marks and its file; which files dp reads and which not; and what marking as checked writes. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { readAcks } from "../../src/core/ackData.js";
import { CodePlan, DiskCode, GitCode, MAX_BYTES, noCode, OverlayCode, type CodeGate, type CodeSource } from "../../src/core/codeFiles.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY, storedMarks, writeMarks } from "../../src/core/contractData.js";
import { ContractMemo, ContractReader, ContractText } from "../../src/core/contractReader.js";
import { contractFilesIn, ContractMoved, contractsOf, contractStamp, GONE, idOf, itemText, markChecked, markPlan, problemText } from "../../src/core/contracts.js";
import { ACCESS_KEY, buildIndex, deleteRelationship, ENDPOINTS_KEY, EXAMPLE_KEY, ModelError } from "../../src/core/modelEdits.js";
import { Project } from "../../src/core/project.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import type { ContractRef } from "../../src/shared/types.js";
import { byHand, writeIntake } from "./findingsFixture.js";
import { tmpDir } from "./helpers.js";
import { API, checkedShop, DAY, itemsOf, look, mark, openApi, ORDER, PAID, PAYMENTS, payShop, POST, problems, put, schema, states, write } from "./contractFixture.js";

const line = (dir: string, id: string) => buildIndex(new Project(dir).workspace).rel(id);
const marks = (dir: string, id: string) => storedMarks(line(dir, id));
const item = (dir: string, id: string, what: string) => itemsOf(look(dir)).find((i) => i.relationshipId === id && i.what === what)!;
const said = (dir: string, id: string, what: string): string => itemText(item(dir, id, what));
/** The OpenAPI file with other operations than the shop's; null takes one out. */
const change = (dir: string, operations: Record<string, Record<string, unknown> | null>, file = "api/payments.json"): void =>
  write(dir, file, openApi(Object.fromEntries(Object.entries({ ...PAYMENTS, ...operations }).flatMap(([k, v]) => (v ? [[k, v]] : [])))));
const gateOf = (dir: string) => {
  const at = projectCodeGate(new Project(dir));
  if ("problem" in at) throw new Error(at.problem);
  return at;
};

const POSTS = "POST /api/payments";
const GETS = "GET /api/payments/{id}";
const GET = "/paths/~1api~1payments~1{id}/get";

describe("what each one who uses a contract is told", () => {
  it("nobody checked it: one item for each operation that the endpoints of a relationship name, and for each who reads the data", () => {
    const dir = payShop();
    expect(states(dir)).toEqual([`web--payments, ${POSTS}: unchecked`, `web--payments, ${GETS}: unchecked`, `app--payments, ${POSTS}: unchecked`, "stats--events, Order: unchecked"]);
    expect(problems(dir)).toEqual([]);
    expect(look(dir).contracts.map((c) => [c.relationshipId, c.producers, c.cannotTell])).toEqual([
      ["web--payments", ["payments"], ["orders--payments"]],
      ["orders--events", ["orders"], []],
    ]);
    expect(item(dir, "web--payments", POSTS)).toMatchObject({ checked: null, elementId: "web", hash: expect.stringMatching(/^1:[0-9a-f]{64}$/) });
    expect(said(dir, "web--payments", POSTS)).toBe("Not checked yet.");
  });

  it("a model without a contract is not looked at", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, null);
    put(dir, "orders--events", CONTRACT_KEY, null);
    const index = buildIndex(new Project(dir).workspace);
    expect(contractFilesIn(index)).toBeNull();
    const never = (): never => {
      throw new Error("asked");
    };
    expect(contractsOf({ index, code: gateOf(dir), facts: never })).toBeNull();
  });

  it("the same as when it was checked, also when only the words of the file changed", () => {
    const dir = checkedShop();
    expect(new Set(itemsOf(look(dir)).map((i) => i.state))).toEqual(new Set(["same"]));
    expect(itemsOf(look(dir)).every((i) => i.finding === null)).toBe(true);
    write(dir, "api/payments.json", JSON.stringify({ ...JSON.parse(openApi(PAYMENTS)), info: { title: "Another title", version: "2" } }, null, 4));
    expect(new Set(itemsOf(look(dir)).map((i) => i.state))).toEqual(new Set(["same"]));
    expect(said(dir, "web--payments", POSTS)).toBe("As it was when it was checked.");
  });

  it("breaking for everybody who uses the operation, and for nobody else", () => {
    const dir = checkedShop();
    change(dir, { [POSTS]: { id: "integer" } });
    expect(states(dir)).toEqual([`web--payments, ${POSTS}: breaking`, `web--payments, ${GETS}: same`, `app--payments, ${POSTS}: breaking`, "stats--events, Order: same"]);
    expect(item(dir, "app--payments", POSTS).changes).toEqual([
      { kind: "type-changed", part: "response 200", path: "id", before: "string", after: "integer" },
      { kind: "removed-field", part: "response 200", path: "total", before: "number" },
    ]);
    expect(said(dir, "app--payments", POSTS)).toBe('Breaking: "id" in response 200 was string and is integer now; "total" is gone from response 200.');
  });

  it("changed when nothing that is known to break is different, with the names of the fields", () => {
    const dir = checkedShop();
    change(dir, { [POSTS]: { ...PAID, currency: "string" } });
    write(dir, "schemas/order.json", JSON.stringify({ type: "object", properties: { id: { type: "string" }, total: { type: "number", minimum: 1 } } }));
    expect(states(dir)).toEqual([`web--payments, ${POSTS}: changed`, `web--payments, ${GETS}: same`, `app--payments, ${POSTS}: changed`, "stats--events, Order: changed"]);
    expect(said(dir, "app--payments", POSTS)).toBe("Changed since it was checked, impact unknown. New: response 200 currency.");
    expect(said(dir, "stats--events", "Order")).toContain("It is no field and no type");
  });

  it("an operation that is gone: breaking for those who checked it and still name it", () => {
    const dir = payShop();
    mark(dir, "app--payments");
    change(dir, { [POSTS]: null });
    // Web has the contract and never checked it: its endpoint is a mistake as far as dp can tell.
    expect(states(dir)).toEqual([`web--payments, ${GETS}: unchecked`, `app--payments, ${POSTS}: breaking`, "stats--events, Order: unchecked"]);
    expect(problems(dir)).toEqual([`unreadable: api/payments.json: it has no operation for ${POSTS}`]);
    expect(item(dir, "app--payments", POSTS)).toMatchObject({ hash: GONE, changes: [{ kind: "removed-operation" }] });
    // Once the endpoint is off the relationship nothing is said.
    put(dir, "app--payments", ENDPOINTS_KEY, [{ method: "GET", path: "/api/payments/{id}" }]);
    expect(states(dir)).toEqual([`web--payments, ${GETS}: unchecked`, `app--payments, ${GETS}: unchecked`, "stats--events, Order: unchecked"]);
  });

  it("an operation that a contract points at and that is gone", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, pointer: POST }]);
    expect(states(dir).slice(0, 2)).toEqual([`web--payments, ${POSTS}: unchecked`, `app--payments, ${POSTS}: unchecked`]);
    mark(dir, "app--payments");
    change(dir, { [POSTS]: null });
    expect(states(dir).slice(0, 2)).toEqual([`web--payments, ${POSTS}: unreadable`, `app--payments, ${POSTS}: breaking`]);
    expect(problems(dir)).toEqual([`unreadable: api/payments.json: it has no operation for ${POSTS}`]);
  });

  it.each(["/paths//api/payments/post", "/paths/~1api~1payments", "/paths/api~1payments/post", "/paths//post", "/paths", "/info"])(
    "a place in the file that is no operation's is named as it was typed, with how one looks: %s",
    (pointer) => {
      const dir = payShop();
      put(dir, "web--payments", CONTRACT_KEY, [{ ...API, pointer }]);
      const why = `api/payments.json: "${pointer}" is not the place of an operation. One looks like /paths/~1api~1payments/post, which is POST /api/payments: inside the path, write / as ~1`;
      expect(states(dir)[0]).toBe(`web--payments, ${pointer}: unreadable`);
      expect(problems(dir)).toEqual([`unreadable: ${why}`]);
      expect(said(dir, "web--payments", pointer)).toBe(`dP cannot read it. ${why}.`);
      // The same name when the file is not there yet.
      fs.rmSync(path.join(dir, "api/payments.json"));
      expect(states(dir)[0]).toBe(`web--payments, ${pointer}: unreadable`);
    },
  );

  it("an operation in another file is not called gone", () => {
    const dir = checkedShop();
    write(dir, "api/payments.json", openApi({ [GETS]: PAYMENTS[GETS]! }, { paths: { "/api/payments": { $ref: "post.json" } } }));
    expect(states(dir)).toEqual([`web--payments, ${GETS}: same`, `web--payments, ${POSTS}: unreadable`, `app--payments, ${POSTS}: unreadable`, "stats--events, Order: same"]);
    expect(problems(dir)).toEqual([`unreadable: api/payments.json: ${POSTS} is in another file, which dP does not follow`]);
  });

  it("a mark of another form of the fingerprint says that it was checked, and never that it changed", () => {
    const dir = checkedShop();
    byHand(dir, (_, idx) => {
      const r = idx.rel("app--payments");
      writeMarks(
        r,
        storedMarks(r).map((m) => ({ ...m, hash: `2:${m.hash.slice(2)}` })),
      );
    });
    expect(item(dir, "app--payments", POSTS)).toMatchObject({ state: "unchecked", checked: { mark: { date: DAY, by: "Ann" } } });
    expect(said(dir, "app--payments", POSTS)).toMatch(/^It was checked on 2026-12-24 by a version of dP that compares in another way/);
  });

  it("a mark whose fields a hand edit broke still says that something changed", () => {
    const dir = checkedShop();
    const [m] = marks(dir, "app--payments");
    put(dir, "app--payments", CONTRACT_SEEN_KEY, [{ ...m, fields: "total" }]);
    change(dir, { [POSTS]: { id: "string" } });
    expect(states(dir)).toContain(`app--payments, ${POSTS}: changed`);
  });

  it("a contract that refers to another file says that a change there is not seen", () => {
    const dir = payShop();
    write(dir, "schemas/order.json", JSON.stringify({ type: "object", properties: { id: { $ref: "id.json" } } }));
    expect(item(dir, "stats--events", "Order").refsElsewhere).toBe(true);
    expect(said(dir, "stats--events", "Order")).toMatch(/It refers to another file, which dP does not follow, so a change there is not seen\.$/);
  });

  it("a contract of a kind that this dP does not know", () => {
    const dir = payShop();
    put(dir, "orders--events", CONTRACT_KEY, [{ kind: "other", file: "order.x" }]);
    expect(look(dir).contracts[1]).toMatchObject({ items: [], problems: [{ state: "unreadable", text: 'order.x: this version of dP cannot read a contract of the kind "other"' }] });
  });

  it("an API file on a relationship that names no endpoints says that nothing is known of what it uses, also when others use the file", () => {
    const dir = payShop();
    put(dir, "orders--payments", CONTRACT_KEY, [API]);
    const [other] = look(dir).contracts.filter((c) => c.relationshipId === "orders--payments");
    expect(other!.problems.map((p) => p.text)).toEqual([
      "api/payments.json: the relationship names no endpoints, so dP does not know which operations it uses. Add its endpoints, or name one operation in the contract",
    ]);
    expect(other!.problems[0]!.finding).toMatchObject({ rule: "contract/unreadable", target: { type: "relationship", id: "orders--payments" } });
    // With an operation in the contract, or an endpoint on the relationship, there is something to watch.
    put(dir, "orders--payments", CONTRACT_KEY, [{ ...API, pointer: POST }]);
    expect(problems(dir)).toEqual([]);
    put(dir, "orders--payments", CONTRACT_KEY, [API]);
    put(dir, "orders--payments", ENDPOINTS_KEY, [{ method: "POST", path: "/api/payments" }]);
    expect(problems(dir)).toEqual([]);
  });

  it("a reader whose letters go is not told any more, but counted as one dP cannot tell of", () => {
    const dir = checkedShop();
    write(dir, "schemas/order.json", schema({ id: "string" }));
    expect(states(dir)).toContain("stats--events, Order: breaking");
    put(dir, "stats--events", ACCESS_KEY, null);
    expect(states(dir).filter((s) => s.startsWith("stats"))).toEqual([]);
    expect(look(dir).contracts[1]!.cannotTell).toEqual(["stats--events"]);
  });
});

describe("samples", () => {
  const SAMPLE: ContractRef = { kind: "sample" };
  function sampled(): string {
    const dir = payShop();
    put(dir, "orders--events", CONTRACT_KEY, [SAMPLE]);
    put(dir, "orders--events", EXAMPLE_KEY, '{"id": "o-1", "total": 3}');
    return dir;
  }

  it("the example data of the one who publishes, by its names and types: another value is no change, and another name is never said to break", () => {
    const dir = sampled();
    expect(states(dir)).toContain("stats--events, Order: unchecked");
    mark(dir, "stats--events");
    expect(marks(dir, "stats--events")).toMatchObject([{ kind: "sample", line: "orders--events", fields: { sample: { "": "object", id: "string", total: "number" } } }]);
    put(dir, "orders--events", EXAMPLE_KEY, '{"total": 99, "id": "o-2"}');
    expect(states(dir)).toContain("stats--events, Order: same");
    put(dir, "orders--events", EXAMPLE_KEY, '{"sum": 3, "id": 7}');
    expect(states(dir)).toContain("stats--events, Order: changed");
    expect(said(dir, "stats--events", "Order")).toBe("Changed since it was checked, impact unknown. New: sum. Gone: total. Of another type: id.");
  });

  it("needs no code folder, and says when there is no example data or no JSON", () => {
    const dir = sampled();
    expect(states(dir, { code: { problem: "Nothing is read here." } })).toContain("stats--events, Order: unchecked");
    put(dir, "orders--events", EXAMPLE_KEY, "id=1");
    expect(problems(dir)).toEqual(["unreadable: the example data of the relationship cannot be used: it is not JSON"]);
    put(dir, "orders--events", EXAMPLE_KEY, null);
    expect(problems(dir)).toEqual(["unreadable: there is no example data on the relationship"]);
    expect(states(dir)).toContain("stats--events, Order: unreadable");
  });

  it("each reason that follows a full stop starts as a sentence does, and dP keeps its small letter", () => {
    const dir = sampled();
    const text = (over: Parameters<typeof look>[1] = {}): string[] => {
      const found = look(dir, over).contracts.find((c) => c.ref.kind === "sample")!;
      return [...found.items.map(itemText), ...found.problems.map((p) => problemText(found, p))];
    };
    put(dir, "orders--events", EXAMPLE_KEY, null);
    expect(text()).toEqual(["dP cannot read it. There is no example data on the relationship.", "There is no example data on the relationship."]);
    put(dir, "orders--events", EXAMPLE_KEY, "id=1");
    const notJson = "The example data of the relationship cannot be used: it is not JSON.";
    expect(text()).toEqual([`dP cannot read it. ${notJson}`, notJson]);
    // The time is over before the contract is looked at.
    const code = { ...gateOf(dir), budget: { ms: 0, bytes: 1_000_000, now: () => 1 } };
    expect(text({ code })).toEqual(["dP stopped before it got to this."]);
    // What it is of, where nothing says which data or endpoints: at the start of what a refused mark says.
    put(dir, "app--payments", ENDPOINTS_KEY, null);
    put(dir, "app--payments", CONTRACT_KEY, [SAMPLE]);
    put(dir, "app--payments", EXAMPLE_KEY, '{"id": 1}');
    const own = item(dir, "app--payments", "the example data");
    expect(() => markPlan(look(dir), "app--payments", [{ id: own.id, hash: "1:other" }])).toThrow(/^The example data changed since you looked at it\./);
  });

  it("a mark that does not say whose example it is of is one of the relationship it stands on", () => {
    const dir = payShop();
    put(dir, "app--payments", CONTRACT_KEY, [SAMPLE]);
    put(dir, "app--payments", EXAMPLE_KEY, '{"id": 1}');
    mark(dir, "app--payments");
    const own = () =>
      look(dir)
        .contracts.find((c) => c.ref.kind === "sample")!
        .items.find((i) => i.relationshipId === "app--payments")!;
    expect(marks(dir, "app--payments").find((m) => m.kind === "sample")).toMatchObject({ line: "app--payments" });
    byHand(dir, (_, idx) => {
      const r = idx.rel("app--payments");
      writeMarks(
        r,
        storedMarks(r).map(({ line: _line, ...m }) => m),
      );
    });
    expect(marks(dir, "app--payments").some((m) => m.line)).toBe(false);
    expect(own().state).toBe("same");
  });
});

describe("a file that was moved", () => {
  const MOVED: ContractRef = { ...API, file: "api/v2/pay.json" };
  function moved(operations: Record<string, Record<string, unknown> | null> = {}): string {
    const dir = checkedShop();
    fs.rmSync(path.join(dir, "api/payments.json"));
    change(dir, operations, "api/v2/pay.json");
    put(dir, "web--payments", CONTRACT_KEY, [MOVED]);
    return dir;
  }

  it("is still held against what was checked, so a break made together with the move is found", () => {
    expect(new Set(itemsOf(look(moved())).map((i) => i.state))).toEqual(new Set(["same"]));
    const dir = moved({ [POSTS]: { id: "string" }, [GETS]: null });
    expect(states(dir)).toEqual([`web--payments, ${POSTS}: breaking`, `web--payments, ${GETS}: breaking`, `app--payments, ${POSTS}: breaking`, "stats--events, Order: same"]);
    expect(said(dir, "app--payments", POSTS)).toBe('Breaking: "total" is gone from response 200. It was checked when the file was api/payments.json.');
  });

  it("is not looked for when a contract about the relationship still names the old file, or the direction is another one", () => {
    const dir = moved();
    change(dir, {});
    put(dir, "web--payments", CONTRACT_KEY, [MOVED, API]);
    expect(states(dir).filter((s) => s.startsWith("app"))).toEqual([`app--payments, ${POSTS}: unchecked`, `app--payments, ${POSTS}: same`]);
    put(dir, "web--payments", CONTRACT_KEY, [{ ...MOVED, direction: "request" }]);
    expect(states(dir).filter((s) => s.startsWith("app"))).toEqual([`app--payments, ${POSTS}: unchecked`]);
  });

  it("the newest of two marks stands in, and marking one operation keeps what the others are compared with", () => {
    const dir = moved({ [POSTS]: { id: "string" }, [GETS]: { id: "string" } });
    byHand(dir, (_, idx) => {
      const r = idx.rel("web--payments");
      const now = storedMarks(r);
      writeMarks(r, [...now.map((m) => ({ ...m, file: "api/older.json", date: "2026-01-01", hash: `1:${"0".repeat(64)}` })), ...now]);
    });
    expect(item(dir, "web--payments", GETS).checked!.mark.date).toBe(DAY);
    mark(dir, "web--payments", [POSTS]);
    expect(states(dir).slice(0, 2)).toEqual([`web--payments, ${POSTS}: same`, `web--payments, ${GETS}: breaking`]);
    // Now that a person said which file it is, what was checked of the other operation goes to that file too, as it was; what nothing is compared with goes.
    expect(marks(dir, "web--payments").map((m) => [m.file, m.pointer])).toEqual([
      ["api/v2/pay.json", POST],
      ["api/v2/pay.json", GET],
    ]);
    expect(said(dir, "web--payments", GETS)).toMatch(/^Breaking: "state" is gone from response 200/);
  });
});

describe("which files are read", () => {
  /** The shop with one contract only, the schema of the orders. */
  const withFile = (file: string): string => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, null);
    put(dir, "orders--events", CONTRACT_KEY, [{ ...ORDER, file }]);
    return dir;
  };

  it("one that is gone, one in YAML, one that is too large and a folder cannot be read", () => {
    const dir = withFile("schemas/order.json");
    write(dir, "schemas/order.json", "type: object\nproperties: {}\n");
    expect(problems(dir)).toEqual(["unreadable: schemas/order.json: it is not JSON, and dP reads JSON only: export it to JSON"]);
    write(dir, "schemas/order.json", `{"type": "object"}${" ".repeat(MAX_BYTES)}`);
    expect(problems(dir)).toEqual(["unreadable: schemas/order.json: it is larger than 1 MB"]);
    fs.rmSync(path.join(dir, "schemas/order.json"));
    expect(problems(dir)).toEqual(["unreadable: schemas/order.json: it is not in the code folder"]);
    fs.mkdirSync(path.join(dir, "schemas/order.json"));
    expect(problems(dir)).toEqual(["unreadable: schemas/order.json: it is not in the code folder"]);
  });

  it("in a draft one that is missing, or that the draft removes, is not in the code folder with the draft's planned code edits, and one it adds is there", () => {
    const dir = withFile("schemas/order.json");
    const plan = new CodePlan(tmpDir());
    const said = (): string[] => problems(dir, { code: projectCodeGate(new Project(dir), new OverlayCode(new DiskCode(dir), plan)) });
    const missing = ["unreadable: schemas/order.json: it is not in the code folder with the draft's planned code edits"];
    expect(said()).toEqual([]);
    const text = fs.readFileSync(path.join(dir, "schemas/order.json"), "utf-8");
    plan.remove("schemas/order.json", text);
    expect(said()).toEqual(missing);
    plan.revert("schemas/order.json");
    fs.rmSync(path.join(dir, "schemas/order.json"));
    expect(said()).toEqual(missing);
    plan.write("schemas/order.json", text, null);
    expect(said()).toEqual([]);
  });

  it("a pointer that leads nowhere is told apart from a file that is gone", () => {
    const dir = withFile("schemas/order.json");
    put(dir, "orders--events", CONTRACT_KEY, [{ ...ORDER, pointer: "/$defs/Gone" }]);
    expect(problems(dir)).toEqual(['unreadable: schemas/order.json: nothing is at "/$defs/Gone" in it']);
    const id = (): string => idOf(look(dir).contracts[0]!.problems[0]!.finding!);
    const inFile = id();
    fs.rmSync(path.join(dir, "schemas/order.json"));
    expect(id()).not.toBe(inFile);
  });

  it("a closed file, one of the project's own folders and a link into them are not looked at, whether or not they are there", () => {
    const dir = withFile("closed/order.json");
    writeIntake(dir, { mustNotOpen: ["closed/**"] });
    const missing = problems(dir);
    expect(missing).toEqual([expect.stringMatching(/^not-checked: closed\/order\.json: /)]);
    write(dir, "closed/order.json", schema({ id: "string" }));
    expect(problems(dir)).toEqual(missing);
    expect(states(dir)).toEqual(["stats--events, Order: not-checked"]);
    expect(itemsOf(look(dir)).every((i) => i.finding === null)).toBe(true);
    put(dir, "orders--events", CONTRACT_KEY, [{ ...ORDER, file: "architecture/workspace.json" }]);
    expect(problems(dir)).toEqual([expect.stringMatching(/^not-checked: architecture\/workspace\.json: /)]);
    fs.symlinkSync(path.join(dir, "architecture"), path.join(dir, "docs"));
    put(dir, "orders--events", CONTRACT_KEY, [{ ...ORDER, file: "docs/workspace.json" }]);
    expect(problems(dir)).toEqual([expect.stringMatching(/^not-checked: docs\/workspace\.json: /)]);
  });

  it("a name that starts with a dot is never opened, also where the source and the gate would", () => {
    const dir = payShop();
    write(dir, ".github/api.json", openApi(PAYMENTS));
    const source = new DiskCode(dir);
    expect(source.read(".github/api.json")).not.toBeNull();
    const gate: CodeGate = { allows: () => true, closed: () => null, mask: (_f, t) => t };
    const reader = new ContractReader({ source, gate });
    expect(reader.at(".github/api.json")).toMatchObject({ state: "not-checked" });
    expect(reader.at("api/payments.json")).not.toHaveProperty("state");
    // In the model such a contract is no contract at all, and `dp check` says so of the stored value.
    put(dir, "web--payments", CONTRACT_KEY, [{ ...API, file: ".github/api.json" }]);
    expect(look(dir).contracts.map((c) => c.relationshipId)).toEqual(["orders--events"]);
  });

  it("a file that the gate refuses for another reason than that it is closed is not opened", () => {
    const dir = payShop();
    const gate: CodeGate = { allows: (rel) => !rel.startsWith("api/"), closed: () => null, mask: (_f, t) => t };
    expect(problems(dir, { code: { source: new DiskCode(dir), gate } })).toEqual(["not-checked: api/payments.json: dP does not open this file"]);
  });

  it("without a code folder nothing is looked at, with the reason", () => {
    const dir = checkedShop();
    const found = look(dir, { code: { source: noCode("The code folder is not there any more."), gate: gateOf(dir).gate } });
    expect(found.notChecked).toBe("Contract files were not checked: The code folder is not there any more.");
    expect(itemsOf(found).map((i) => [i.relationshipId, i.state, i.checked !== null])).toEqual([
      ["web--payments", "not-checked", true],
      ["web--payments", "not-checked", true],
      ["app--payments", "not-checked", true],
      ["stats--events", "not-checked", true],
    ]);
  });

  it("what was checked of an API file that cannot be read is listed, for those who checked it", () => {
    const dir = payShop();
    mark(dir, "app--payments");
    write(dir, "api/payments.json", "openapi: 3.0.0\n");
    expect(states(dir)).toEqual([`app--payments, ${POSTS}: unreadable`, "stats--events, Order: unchecked"]);
    expect(item(dir, "app--payments", POSTS).checked).not.toBeNull();
  });

  it("in a git version the committed text counts, and a link is not followed", () => {
    const dir = checkedShop();
    fs.symlinkSync("order.json", path.join(dir, "schemas/link.json"));
    const git = (...args: string[]): string =>
      execFileSync("git", ["-c", "user.name=Ann", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf-8" }).trim();
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "The shop");
    const sha = git("rev-parse", "HEAD");
    write(dir, "schemas/order.json", schema({ id: "string" }));
    const at = projectCodeGate(new Project(dir), new GitCode(dir, "", sha, "git main"));
    expect(states(dir)).toContain("stats--events, Order: breaking");
    expect(states(dir, { code: at })).toContain("stats--events, Order: same");
    put(dir, "orders--events", CONTRACT_KEY, [{ ...ORDER, file: "schemas/link.json" }]);
    expect(problems(dir, { code: at })).toEqual(["not-checked: schemas/link.json: it is a link, and dP does not follow one here"]);
    expect(problems(dir)).toEqual([]);
  });

  it("stops at a limit of time or bytes, and says which files it did not get to", () => {
    const dir = payShop();
    let t = 0;
    const slow = { ...gateOf(dir), budget: { ms: 5, bytes: 1e6, now: () => (t += 10) } };
    expect(problems(dir, { code: slow })).toEqual(["not-checked: api/payments.json: dP stopped before it got to this", "not-checked: schemas/order.json: dP stopped before it got to this"]);
    expect(problems(dir, { code: { ...gateOf(dir), budget: { ms: 1e6, bytes: 10 } } })).toHaveLength(2);
  });
});

describe("each file once, and what is remembered", () => {
  it("a file that several contracts name is read once in a run", () => {
    const dir = payShop();
    put(dir, "app--payments", CONTRACT_KEY, [API, { ...API, direction: "request" }, { ...API, pointer: POST }]);
    const { source, gate } = gateOf(dir);
    const reads: string[] = [];
    const counted = Object.create(source, {
      readMany: {
        value: (rels: readonly string[], max?: number) => {
          reads.push(...rels);
          return source.readMany!(rels, max);
        },
      },
    }) as CodeSource;
    expect(itemsOf(look(dir, { code: { source: counted, gate } })).length).toBeGreaterThan(4);
    expect(reads.sort()).toEqual(["api/payments.json", "schemas/order.json"]);
  });

  it("a text that did not change is not parsed again, and one that changed is", () => {
    const dir = payShop();
    const memo = new ContractMemo();
    const operations = (m: ContractMemo) => new ContractReader(gateOf(dir), [], m).operations(API);
    const first = operations(memo);
    expect(first).toHaveLength(3);
    // The same list, which is how who uses what is known without matching every endpoint again.
    expect(operations(memo)).toBe(first);
    expect(operations(new ContractMemo())).not.toBe(first);
    change(dir, { [POSTS]: null });
    expect(operations(memo)).toHaveLength(2);
  });

  it("neither what was found nor what is different is worked out again while the file and the marks are the same", () => {
    const dir = checkedShop();
    change(dir, { [POSTS]: { id: "string" } });
    const memo = new ContractMemo();
    const shape = vi.spyOn(ContractText.prototype, "shape");
    try {
      const first = states(dir, { memo });
      expect(first).toContain("web--payments, POST /api/payments: breaking");
      const made = shape.mock.calls.length;
      expect(made).toBeGreaterThan(0);
      expect(states(dir, { memo })).toEqual(first);
      expect(shape.mock.calls.length).toBe(made);
    } finally {
      shape.mockRestore();
    }
  });

  it("forgets what was not asked for the longest when there is too much, and still answers", () => {
    const dir = payShop();
    const small = new ContractMemo(1_500);
    const operations = () => new ContractReader(gateOf(dir), [], small).operations(API);
    const first = operations();
    expect(operations()).toBe(first);
    for (let i = 0; i < 5; i++) {
      write(dir, `schemas/s${i}.json`, schema({ [`f${i}`]: "string" }));
      expect(new ContractReader(gateOf(dir), [], small).fingerprint({ ...ORDER, file: `schemas/s${i}.json` })).toMatch(/^1:/);
    }
    const again = operations();
    expect(again).toEqual(first);
    expect(again).not.toBe(first);
    // What is asked for all the time stays, whatever else comes.
    for (let i = 5; i < 10; i++) {
      write(dir, `schemas/s${i}.json`, schema({ [`f${i}`]: "string" }));
      new ContractReader(gateOf(dir), [], small).fingerprint({ ...ORDER, file: `schemas/s${i}.json` });
      expect(operations()).toBe(again);
    }
    expect(states(dir, { memo: new ContractMemo(0) })).toEqual(states(dir));
  });

  it("the stamp of the files changes with a file and with the model", () => {
    const dir = payShop();
    const stamp = (): string => {
      const project = new Project(dir);
      return contractStamp(contractFilesIn(buildIndex(project.workspace)) ?? [], project);
    };
    const first = stamp();
    expect(stamp()).toBe(first);
    change(dir, { [POSTS]: null });
    const second = stamp();
    expect(second).not.toBe(first);
    fs.rmSync(path.join(dir, "api/payments.json"));
    expect(stamp()).not.toBe(second);
    put(dir, "web--payments", CONTRACT_KEY, null);
    put(dir, "orders--events", CONTRACT_KEY, null);
    expect(stamp()).toBe("");
  });
});

describe("marking as checked", () => {
  it("writes one mark for each operation, with who and when, and no value of the file", () => {
    const dir = payShop();
    mark(dir, "web--payments", undefined, { by: " Ann\nLee ", date: DAY });
    expect(marks(dir, "web--payments")).toHaveLength(2);
    expect(marks(dir, "web--payments").find((m) => m.pointer === POST)).toEqual({
      kind: "openapi",
      file: "api/payments.json",
      pointer: POST,
      direction: "response",
      hash: expect.stringMatching(/^1:/),
      fields: { "response 200": { "": "object", id: "string", total: "number" } },
      by: "Ann Lee",
      date: DAY,
    });
    // Nobody signed in: no name, and none that is made up.
    mark(dir, "web--payments", [POSTS], { by: null, date: "2026-12-25" });
    expect(new Map(marks(dir, "web--payments").map((m) => [m.pointer, [m.by, m.date]]))).toEqual(
      new Map([
        [POST, [undefined, "2026-12-25"]],
        [GET, ["Ann Lee", DAY]],
      ]),
    );
    expect(new Project(dir).loadErrors).toEqual([]);
  });

  it("an operation that is gone is marked by taking its mark away", () => {
    const dir = checkedShop();
    change(dir, { [POSTS]: null });
    mark(dir, "app--payments", [POSTS]);
    expect(line(dir, "app--payments").properties?.[CONTRACT_SEEN_KEY]).toBeUndefined();
    expect(states(dir)).toEqual([`web--payments, ${GETS}: same`, `web--payments, ${POSTS}: breaking`, "stats--events, Order: same"]);
  });

  it("refuses what is not as the person saw it, what is not there and what dP cannot read", () => {
    const dir = payShop();
    const seen = item(dir, "app--payments", POSTS);
    const plan = (asked: { id: string; hash: string | null }) => markPlan(look(dir), "app--payments", [asked]);
    expect(plan(seen).items).toHaveLength(1);
    change(dir, { [POSTS]: { id: "string" } });
    expect(() => plan(seen)).toThrow(ContractMoved);
    expect(() => plan(seen)).toThrow("POST /api/payments changed since you looked at it. Look at it again, then mark it as checked.");
    expect(() => plan({ id: "0".repeat(16), hash: seen.hash })).toThrow(ContractMoved);
    expect(() => markPlan(null, "app--payments", [seen])).toThrow(ContractMoved);
    mark(dir, "app--payments");
    write(dir, "api/payments.json", "openapi: 3\n");
    expect(() => plan({ id: seen.id, hash: null })).toThrow(/^POST \/api\/payments cannot be marked as checked\. dP cannot read it\./);
    expect(() => plan({ id: seen.id, hash: null })).not.toThrow(ContractMoved);
  });

  it("takes away the acknowledgement of the finding it answers, and no other", () => {
    const dir = checkedShop();
    change(dir, { [POSTS]: { id: "string" }, [GETS]: {} });
    const ids = [POSTS, GETS].map((w) => idOf(item(dir, "web--payments", w).finding!));
    byHand(dir, (ws, idx) => {
      for (const finding of ids) acknowledgeFinding(ws, idx, { type: "relationship", id: "web--payments" }, { finding, reason: "Known.", date: DAY });
    });
    mark(dir, "web--payments", [POSTS]);
    expect(readAcks(line(dir, "web--payments")).map((a) => a.finding)).toEqual([ids[1]]);
  });

  it("drops the marks of contracts that are not in the model any more, and keeps what a newer dP wrote in one", () => {
    const dir = checkedShop();
    byHand(dir, (_, idx) => {
      const r = idx.rel("web--payments");
      const all = storedMarks(r);
      const post = all.find((m) => m.pointer === POST)!;
      writeMarks(r, [...all.filter((m) => m !== post), { ...post, note: "from a newer dP" }, { ...post, file: "api/other.json", pointer: "/paths/~1x/get" }]);
    });
    mark(dir, "web--payments", [POSTS]);
    expect(new Map(marks(dir, "web--payments").map((m) => [m.pointer, [m.file, m.note]]))).toEqual(
      new Map([
        [POST, ["api/payments.json", "from a newer dP"]],
        [GET, ["api/payments.json", undefined]],
      ]),
    );
  });

  it("holds at most 60: marks that nothing is compared with make room, and then it says no", () => {
    const dir = payShop();
    const names = Array.from({ length: 61 }, (_, i) => `/p${i}`);
    write(dir, "api/payments.json", openApi(Object.fromEntries(names.map((n) => [`GET ${n}`, PAID]))));
    const name = (list: readonly string[]): void =>
      put(
        dir,
        "web--payments",
        ENDPOINTS_KEY,
        list.map((p) => ({ method: "GET", path: p })),
      );
    name(names.slice(0, 60));
    mark(dir, "web--payments");
    expect(marks(dir, "web--payments")).toHaveLength(60);
    name(names);
    expect(() => mark(dir, "web--payments", ["GET /p60"])).toThrow('One relationship holds at most 60 things that were checked. "Web → Payments" would have 61.');
    name(names.slice(5));
    mark(dir, "web--payments", ["GET /p60"]);
    expect(marks(dir, "web--payments")).toHaveLength(56);
  });

  it("does not write over a stored value that cannot be used, nor on a relationship that is gone", () => {
    const dir = payShop();
    const plan = markPlan(look(dir), "app--payments", [item(dir, "app--payments", POSTS)]);
    put(dir, "app--payments", CONTRACT_SEEN_KEY, '{"broken": true}');
    const { workspace } = new Project(dir);
    expect(() => markChecked(buildIndex(workspace), plan, { date: DAY })).toThrow(
      /^What was checked of the contracts of "App → Payments" cannot be used: .* Fix dp\.contract\.seen there in workspace\.json first\.$/,
    );
    deleteRelationship(workspace, "app--payments");
    expect(() => markChecked(buildIndex(workspace), plan, { date: DAY })).toThrow(ModelError);
  });
});
