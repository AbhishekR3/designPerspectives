/** The findings about contracts (Wave 13): what each says, when an acknowledgement of one counts and when it ends, what the rules' switches and a role's "Cannot see" list do to them, what `dp check` and the home page make of them, and live calls held against the example data. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { RefSources } from "../../src/core/attachmentRefs.js";
import { refSourcesOf } from "../../src/core/cliReports.js";
import { CommentStore, commentsPath } from "../../src/core/comments.js";
import { computeFindings, type ComputedFindings, type FindingsInput } from "../../src/core/findingChecks.js";
import { CONTRACT_KEY, CONTRACT_SEEN_KEY } from "../../src/core/contractData.js";
import { Drafts } from "../../src/core/drafts.js";
import { projectCard } from "../../src/core/homeSummary.js";
import type { LiveShape } from "../../src/core/contractFindings.js";
import { sampleShape } from "../../src/core/contractShape.js";
import { contractsResponse } from "../../src/core/contracts.js";
import { createElement, DATA_KEY, ENDPOINTS_KEY, EXAMPLE_KEY, updateElement } from "../../src/core/modelEdits.js";
import { modelRun } from "../../src/core/modelRun.js";
import { Project } from "../../src/core/project.js";
import { changeRules } from "../../src/core/rules/settings.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { sightOf } from "../../src/core/visibleModel.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import { REFERS_ELSEWHERE } from "../../src/shared/contractText.js";
import { HIDDEN_NOT_CHECKED } from "../../src/shared/hidingWords.js";
import type { RuleId } from "../../src/shared/rules.js";
import type { Finding } from "../../src/shared/types.js";
import { API, checkedShop, DAY, mark, openApi, PAID, PAYMENTS, payShop, put, schema, write } from "./contractFixture.js";
import { acknowledge, check, inputOf, writeIntake } from "./findingsFixture.js";
import { client, ok, type Client } from "./helpers.js";
import { SECRET } from "./visibleFixture.js";

const input = (dir: string, over: Partial<FindingsInput> = {}): FindingsInput => inputOf(dir, { contracts: projectCodeGate(new Project(dir)), ...over });
const run = (dir: string, over: Partial<FindingsInput> = {}): ComputedFindings => computeFindings(input(dir, over));
const about = (r: Pick<ComputedFindings, "items">): Finding[] => r.items.map((i) => i.finding).filter((f) => f.rule.startsWith("contract/"));
const of = (r: Pick<ComputedFindings, "items">, rule: RuleId): Finding[] => about(r).filter((f) => f.rule === rule);
const titles = (r: ComputedFindings): string[] => about(r).map((f) => f.title);
const list = (dir: string, over: Partial<FindingsInput> = {}) => {
  const given = input(dir, over);
  return contractsResponse({ index: given.index, run: computeFindings(given) });
};
const change = (dir: string, post: Record<string, unknown> | null): void =>
  write(dir, "api/payments.json", openApi(post ? { ...PAYMENTS, "POST /api/payments": post } : { "GET /api/payments/{id}": PAYMENTS["GET /api/payments/{id}"]! }));
const rules = (dir: string, overrides: Parameters<typeof changeRules>[1]["overrides"]): void => void new Project(dir).edit((_ws, sc) => changeRules(sc, { overrides }));

describe("what a finding about a contract says", () => {
  it("nobody checked it: a suggestion for each one who uses it", () => {
    const dir = payShop();
    const found = about(run(dir));
    expect(found.map((f) => [f.rule, f.severity, f.target.type === "relationship" && f.target.id, f.title])).toEqual([
      ["contract/unchecked", "info", "web--payments", 'Not checked for "Web" yet: what "Payments" answers (POST /api/payments)'],
      ["contract/unchecked", "info", "web--payments", 'Not checked for "Web" yet: what "Payments" answers (GET /api/payments/{id})'],
      ["contract/unchecked", "info", "app--payments", 'Not checked for "App" yet: what "Payments" answers (POST /api/payments)'],
      ["contract/unchecked", "info", "stats--events", 'Not checked for "Stats" yet: what "Orders" sends (Order)'],
    ]);
    expect(found[3]!.evidence).toEqual([{ path: "schemas/order.json" }, { element: "stats" }, { element: "orders" }]);
  });

  it("a change that breaks: the fields with their part, when it was checked and what to do; never who checked it", () => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    const [web, app] = of(run(dir), "contract/breaking");
    expect(web).toMatchObject({
      severity: "warning",
      class: "computed",
      title: 'What "Payments" answers (POST /api/payments) changed in a way that can break "Web"',
      detail: 'It was checked on 2026-12-24. Since then: "total" is gone from response 200. Look at what "Web" does with it, then press "Mark as checked".',
    });
    expect(app!.target).toEqual({ type: "relationship", id: "app--payments" });
    expect(JSON.stringify(about(run(dir)))).not.toContain("Ann");
  });

  it("at most ten changes are named, and the rest is counted", () => {
    const dir = payShop();
    const many = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`f${i + 10}`, "string"]));
    change(dir, many);
    mark(dir, "app--payments");
    change(dir, {});
    const [f] = of(run(dir), "contract/breaking");
    expect(f!.detail.match(/ is gone from /g)).toHaveLength(10);
    expect(f!.detail).toContain("; and 4 more.");
  });

  it("a change that dP cannot judge, an operation that is gone and a file dP cannot read", () => {
    const dir = checkedShop();
    change(dir, null);
    write(dir, "schemas/order.json", schema({ id: "string", total: "number", note: "string" }));
    expect(titles(run(dir))).toEqual([
      'POST /api/payments of "Payments" is gone, and "Web" uses it',
      'POST /api/payments of "Payments" is gone, and "App" uses it',
      'What "Orders" sends (Order) changed since it was checked for "Stats"',
    ]);
    expect(of(run(dir), "contract/changed")[0]!.detail).toBe('It was checked on 2026-12-24. New: message note. dP cannot tell whether that breaks "Stats". Look at it, then press "Mark as checked".');
    write(dir, "api/payments.json", "openapi: 3.0.0\n");
    expect(of(run(dir), "contract/unreadable")).toMatchObject([
      {
        target: { type: "relationship", id: "web--payments" },
        title: 'dP cannot use the contract of "Web → Payments": api/payments.json',
        detail: "api/payments.json: it is not JSON, and dP reads JSON only: export it to JSON. Until this is fixed dP cannot say when it changes.",
        evidence: [{ path: "api/payments.json" }, { element: "web" }, { element: "payments" }],
      },
    ]);
  });

  it("two contracts that name the same operation of a file make one finding", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, [API, { ...API, pointer: "/paths/~1api~1payments/post" }]);
    expect(of(run(dir), "contract/unchecked").filter((f) => f.target.type === "relationship" && f.target.id === "app--payments")).toHaveLength(1);
    expect(new Set(about(run(dir)).map((f) => f.id)).size).toBe(about(run(dir)).length);
  });

  it("the example data of two others in one finding, whose ID names neither", () => {
    const dir = payShop();
    put(dir, "web--payments", CONTRACT_KEY, [{ kind: "sample" }]);
    put(dir, "web--payments", EXAMPLE_KEY, '{"id": 1}');
    put(dir, "orders--payments", CONTRACT_KEY, [{ kind: "sample" }]);
    put(dir, "orders--payments", ENDPOINTS_KEY, [{ method: "POST", path: "/api/payments" }]);
    put(dir, "orders--payments", EXAMPLE_KEY, '{"id": 1}');
    const found = of(run(dir), "contract/unchecked").filter((f) => f.target.type === "relationship" && f.target.id === "app--payments");
    expect(found.map((f) => f.title)).toEqual(['Not checked for "App" yet: the example data of "Web → Payments", "Orders → Payments"']);
    // It names both, so who may not see one of them is not told of it.
    const [item] = run(dir).items.filter((i) => i.finding.id === found[0]!.id);
    expect(item!.involved).toEqual(expect.arrayContaining(["web--payments", "orders--payments", "app--payments", "payments"]));
    // With example data of its own there are two things to check, and two findings.
    put(dir, "app--payments", CONTRACT_KEY, [{ kind: "sample" }]);
    put(dir, "app--payments", EXAMPLE_KEY, '{"id": 1}');
    expect(titles(run(dir)).filter((t) => t.includes('for "App"'))).toEqual([
      'Not checked for "App" yet: the example data of "Web → Payments", "Orders → Payments"',
      'Not checked for "App" yet: the example data of "App → Payments"',
    ]);
  });

  it("a contract that refers to another file: the finding says what dP does not see", () => {
    const dir = payShop();
    write(dir, "schemas/order.json", JSON.stringify({ type: "object", properties: { id: { type: "string" }, of: { $ref: "other.json" } } }));
    expect(of(run(dir), "contract/unchecked").map((f) => f.couldNotCheck)).toEqual([undefined, undefined, undefined, [REFERS_ELSEWHERE]]);
  });
});

describe("an acknowledgement of a finding about a contract", () => {
  const broken = (): string => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    acknowledge(dir, of(run(dir), "contract/breaking"));
    return dir;
  };

  it("counts while the contract is as it is, and ends when it changes again", () => {
    const dir = broken();
    expect(of(run(dir), "contract/breaking").every((f) => f.acknowledged)).toBe(true);
    expect(run(dir).stale).toEqual([]);
    change(dir, { id: "integer" });
    expect(of(run(dir), "contract/breaking").some((f) => f.acknowledged)).toBe(false);
    expect(run(dir).stale.map((s) => s.rule)).toEqual(["contract/breaking", "contract/breaking"]);
  });

  it("goes with the mark that answers the finding", () => {
    const dir = broken();
    for (const id of ["web--payments", "app--payments"]) mark(dir, id);
    expect(about(run(dir))).toEqual([]);
    expect(run(dir).stale).toEqual([]);
  });

  it("is not called stale while the file cannot be read or may not be looked at, nor when nobody looks at contracts", () => {
    const dir = broken();
    write(dir, "api/payments.json", "{");
    expect(run(dir).stale).toEqual([]);
    expect(run(dir).notChecked).toContainEqual({ rules: ["contract/breaking", "contract/changed", "contract/unchecked"], reason: "What changed in the contracts that dP cannot read is not known." });
    change(dir, { id: "string" });
    writeIntake(dir, { mustNotOpen: ["api/**"] });
    expect(run(dir).stale).toEqual([]);
    expect(run(dir, { contracts: undefined }).stale).toEqual([]);
    // With the contract gone from the model there is nothing left to acknowledge.
    put(dir, "web--payments", CONTRACT_KEY, null);
    expect(run(dir).stale).toHaveLength(2);
  });

  it("a rule that is off gives no finding and makes nothing stale, and one made a problem is a problem", () => {
    const dir = broken();
    rules(dir, { "contract/breaking": { off: true } });
    expect(about(run(dir))).toEqual([]);
    expect(run(dir).stale).toEqual([]);
    expect(list(dir).contracts[0]!.items[0]).toMatchObject({ state: "breaking", finding: null, acknowledged: false });
    rules(dir, { "contract/breaking": { off: false, severity: "error" } });
    // An error cannot be acknowledged.
    expect(of(run(dir), "contract/breaking").map((f) => [f.severity, f.acknowledged])).toEqual([
      ["error", undefined],
      ["error", undefined],
    ]);
    expect(check(dir).errors).toHaveLength(2);
  });
});

describe("what was not checked", () => {
  it("nothing at all is said of a model without a contract, whatever the caller gives", () => {
    const dir = payShop();
    for (const id of ["web--payments", "orders--events"]) put(dir, id, CONTRACT_KEY, null);
    const plain = computeFindings(inputOf(dir));
    expect(plain.contracts).toBeNull();
    expect(run(dir)).toEqual(plain);
    expect(run(dir, { contracts: { problem: "Closed." } })).toEqual(plain);
    expect([...plain.notChecked.flatMap((n) => n.rules), ...plain.items.map((i) => i.finding.rule)].filter((r) => r.startsWith("contract/"))).toEqual([]);
    expect(JSON.stringify(check(dir))).not.toMatch(/contract/i);
  });

  it("the reason of the caller, and why a file is closed", () => {
    const dir = payShop();
    const said = (r: Pick<ComputedFindings, "notChecked">): string[] => r.notChecked.filter((n) => n.rules.includes("contract/breaking")).map((n) => n.reason);
    expect(said(run(dir, { contracts: { problem: "Not today." } }))).toEqual(["Contract files were not checked: Not today."]);
    expect(run(dir, { contracts: { problem: "Not today." } }).notes).toContain("Contract files were not checked: Not today.");
    expect(about(run(dir, { contracts: { problem: "Not today." } }))).toEqual([]);
    expect(said(computeFindings(inputOf(dir)))).toHaveLength(1);
    expect(said(modelRun(new Project(dir)).run)).toEqual(["Contract files were not checked: Only the model was looked at here."]);
    writeIntake(dir, { mustNotOpen: ["api/**"] });
    expect(said(run(dir))).toEqual([expect.stringMatching(/^1 contract file was not checked \(api\/payments\.json\): .+\.$/)]);
    expect(run(dir).notes).toEqual(said(run(dir)));
    expect(titles(run(dir))).toHaveLength(1);
  });

  it("contracts and marks that are no list", () => {
    const dir = checkedShop();
    put(dir, "orders--events", CONTRACT_KEY, "{}");
    put(dir, "app--payments", CONTRACT_SEEN_KEY, "{}");
    expect(
      run(dir)
        .notChecked.map((n) => n.reason)
        .filter((r) => r.startsWith("Some")),
    ).toEqual([
      "Some of the model's contracts cannot be read (dp.contract is not a list), so the checks saw only the rest.",
      "Some of the model's marks of contracts that were checked cannot be read (dp.contract.seen is not a list), so the checks saw only the rest.",
    ]);
  });
});

describe('for a person whose role has a "Cannot see" list', () => {
  /** The shop with changed contracts, where one element is hidden. */
  const hiding = (id: string, dir = checkedShop()): { dir: string; over: Partial<FindingsInput> } => {
    change(dir, { id: "string" });
    write(dir, "schemas/order.json", schema({ id: "string" }));
    new Project(dir).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
      updateElement(ws, sc, id, { tags: { Access: "Secret" } });
    });
    const project = new Project(dir);
    return { dir, over: { hidden: sightOf(project, SECRET).see(project).hidden } };
  };
  const targets = (r: ComputedFindings): unknown[] => of(r, "contract/breaking").map((f) => f.target.type === "relationship" && f.target.id);

  it("a hidden publisher or a hidden holder of the data takes the whole finding away, and the contract from the list", () => {
    for (const id of ["orders", "events"]) {
      const { dir, over } = hiding(id);
      expect(targets(run(dir)), id).toEqual(["web--payments", "app--payments", "stats--events"]);
      expect(targets(run(dir, over)), id).toEqual(["web--payments", "app--payments"]);
      expect(
        list(dir, over).contracts.map((c) => c.relationshipId),
        id,
      ).toEqual(["web--payments"]);
      expect(JSON.stringify([list(dir, over), about(run(dir, over))]), id).not.toMatch(/order/i);
    }
  });

  it("example data needs no file to be closed: a hidden publisher or part that holds the data takes it away as well", () => {
    for (const id of ["orders", "queue"]) {
      const dir = payShop();
      new Project(dir).edit((ws) => createElement(ws, { kind: "component", parentId: "events", name: "Queue", description: "Holds them." }));
      put(dir, "events", DATA_KEY, null);
      put(dir, "queue", DATA_KEY, [{ name: "Order", kind: "topic" }]);
      // The one who reads has the contract, so the relationship and its two ends are seen.
      put(dir, "orders--events", CONTRACT_KEY, null);
      put(dir, "stats--events", CONTRACT_KEY, [{ kind: "sample" }]);
      put(dir, "stats--events", EXAMPLE_KEY, '{"id": 1}');
      const { over } = hiding(id, dir);
      const rows = (o?: Partial<FindingsInput>): string[] => list(dir, o).contracts.map((c) => c.relationshipId);
      const told = (o?: Partial<FindingsInput>): string[] => titles(run(dir, o)).filter((t) => t.includes("Stats"));
      expect([rows(), told().length], id).toEqual([["web--payments", "stats--events"], 1]);
      expect([rows(over), told(over)], id).toEqual([["web--payments"], []]);
    }
  });

  it("the same file on a relationship they see and on a hidden one: who uses both is told by the first, and nothing of the second", () => {
    const shop = checkedShop();
    put(shop, "app--payments", CONTRACT_KEY, [API]);
    put(shop, "orders--payments", ENDPOINTS_KEY, [{ method: "POST", path: "/api/payments" }]);
    mark(shop, "orders--payments");
    const { dir, over } = hiding("app", shop);
    const ofOrders = (r: ComputedFindings): Finding[] => of(r, "contract/breaking").filter((f) => f.target.type === "relationship" && f.target.id === "orders--payments");
    const rows = list(dir).contracts.filter((c) => c.items.some((i) => i.consumer.relationshipId === "orders--payments"));
    expect(
      rows.map((c) => c.relationshipId),
      "both rows have the one who uses it",
    ).toEqual(["web--payments", "app--payments"]);
    expect(ofOrders(run(dir))).toHaveLength(1);
    expect(ofOrders(run(dir, over)), "the same finding as for everybody").toEqual(ofOrders(run(dir)));
    expect(JSON.stringify([list(dir, over), about(run(dir, over))])).not.toMatch(/"App"|app--/);
  });

  it("a hidden consumer: the others are told as before, and it is not counted", () => {
    const { dir, over } = hiding("app");
    expect(targets(run(dir, over))).toEqual(["web--payments", "stats--events"]);
    expect(list(dir, over).contracts[0]!.items.map((i) => i.consumer.name)).toEqual(["Web", "Web"]);
    const quiet = hiding("orders");
    expect([list(quiet.dir).contracts[0]!.cannotTell, list(quiet.dir, quiet.over).contracts[0]!.cannotTell]).toEqual([1, 0]);
  });

  it("the one who has the contract is hidden: nobody else is told of it", () => {
    const { dir, over } = hiding("web");
    expect(targets(run(dir))).toContain("app--payments");
    expect(targets(run(dir, over))).toEqual(["stats--events"]);
    expect(list(dir, over).contracts.map((c) => c.relationshipId)).toEqual(["orders--events"]);
  });

  it("an operation that only a hidden consumer uses is not named, nor why its file was not looked at", () => {
    const dir = checkedShop();
    put(dir, "web--payments", ENDPOINTS_KEY, [{ method: "GET", path: "/api/payments/{id}" }]);
    const { over } = hiding("app", dir);
    write(dir, "api/payments.json", openApi({ "GET /api/payments/{id}": PAYMENTS["GET /api/payments/{id}"]! }, { paths: { "/api/payments": { $ref: "post.json" } } }));
    expect(of(run(dir), "contract/unreadable")).toHaveLength(1);
    expect(list(dir).contracts[0]!.problems).toEqual([
      { text: "api/payments.json: POST /api/payments is in another file, which dP does not follow.", finding: expect.any(String), acknowledged: false },
    ]);
    expect(of(run(dir, over), "contract/unreadable")).toEqual([]);
    expect(list(dir, over).contracts[0]!.problems).toEqual([]);
    const closed = hiding("web");
    writeIntake(closed.dir, { mustNotOpen: ["api/**"] });
    expect(
      run(closed.dir, closed.over)
        .notChecked.filter((n) => n.rules.includes("contract/breaking"))
        .map((n) => n.reason),
    ).toEqual([HIDDEN_NOT_CHECKED]);
  });

  it("a file that a hidden relationship names as its contract is closed, under any name", () => {
    const dir = payShop();
    fs.symlinkSync("payments.json", path.join(dir, "api/link.json"));
    put(dir, "orders--payments", CONTRACT_KEY, [{ ...API, file: "api/link.json", pointer: "/paths/~1api~1payments/post" }]);
    const { over } = hiding("web", dir);
    expect(list(dir).contracts.map((c) => c.ref.file)).toEqual(["api/payments.json", "api/link.json", "schemas/order.json"]);
    expect(list(dir, over).contracts.map((c) => c.ref.file)).toEqual(["schemas/order.json"]);
    expect(JSON.stringify(about(run(dir, over)))).not.toContain("api/");
  });
});

describe("the list of contracts", () => {
  it("has the findings of the same run, what was checked and by whom, and what each one is told", () => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    const r = run(dir);
    acknowledge(dir, [of(r, "contract/breaking")[0]!]);
    const { contracts, notChecked } = list(dir);
    expect(notChecked).toBeNull();
    expect(contracts[0]).toMatchObject({ relationshipId: "web--payments", ref: API, producers: [{ id: "payments", name: "Payments" }], cannotTell: 1, problems: [] });
    expect(contracts[0]!.items.map((i) => [i.consumer, i.what, i.state, i.finding, i.acknowledged])).toEqual([
      [{ elementId: "web", name: "Web", relationshipId: "web--payments" }, "POST /api/payments", "breaking", of(r, "contract/breaking")[0]!.id, true],
      [{ elementId: "web", name: "Web", relationshipId: "web--payments" }, "GET /api/payments/{id}", "same", null, false],
      [{ elementId: "app", name: "App", relationshipId: "app--payments" }, "POST /api/payments", "breaking", of(r, "contract/breaking")[1]!.id, false],
    ]);
    expect(contracts[0]!.items[0]!.checked).toEqual({ by: "Ann", date: DAY });
    write(dir, "api/payments.json", "{");
    const [row] = list(dir).contracts;
    expect(row!.items.map((i) => [i.state, i.finding])).toEqual(Array.from({ length: 3 }, () => ["unreadable", row!.problems[0]!.finding]));
    expect(row!.problems[0]!.finding).toBe(of(run(dir), "contract/unreadable")[0]!.id);
    expect(list(dir, { contracts: { problem: "Closed." } }).notChecked).toBe("Contract files were not checked: Closed.");
  });
});

describe("dp check, the findings of the server and the home page", () => {
  it("dp check: a line for each change and each contract it cannot read, and one line for all that nobody checked", () => {
    const dir = payShop();
    mark(dir, "app--payments");
    change(dir, { id: "integer" });
    fs.rmSync(path.join(dir, "schemas/order.json"));
    // The system Shop has lines between its own parts only, which is another rule's business.
    const { warnings, infos } = check(dir, { leaveOut: ["c4/unconnected"] });
    expect(warnings).toEqual([
      'The contract of "Orders → Events" cannot be used: schemas/order.json: it is not in the code folder.',
      'What "Payments" answers (POST /api/payments) changed in a way that can break "App": "id" in response 200 was string and is integer now; "total" is gone from response 200.',
    ]);
    expect(infos).toEqual(['2 contracts are not checked yet: what "Payments" answers (POST /api/payments) for "Web", what "Payments" answers (GET /api/payments/{id}) for "Web".']);
    writeIntake(dir, { mustNotOpen: ["api/**"] });
    expect(check(dir).infos).toEqual([expect.stringMatching(/^1 contract file was not checked \(api\/payments\.json\)/)]);
  });

  it("the server asks for them with every version", async () => {
    const dir = checkedShop();
    change(dir, { id: "string" });
    const { findings } = await ok(client(dir).get("/api/findings"));
    expect(findings.filter((f: Finding) => f.rule === "contract/breaking")).toHaveLength(2);
  });

  it("the server tells a person who may not see all why a file is closed, without the pattern that closes it", async () => {
    const dir = checkedShop();
    saveRoles(dir, [...presetRoles(), { id: "guest", name: "Guest", permissions: ["open"], defaultLens: "architect", cannotSee: ["Access: Secret"] }], null);
    writeIntake(dir, { mustNotOpen: ["api/**"] });
    const said = async (who: Client): Promise<string[]> => {
      const { notChecked } = await ok(who.get("/api/findings"));
      return notChecked.map((n: { reason: string }) => n.reason).filter((r: string) => r.startsWith("1 contract file"));
    };
    expect(await said(client(dir))).toEqual([expect.stringMatching(/^1 contract file was not checked \(api\/payments\.json\): .+ \("api\/\*\*"\)\.$/)]);
    const [reason, ...more] = await said(await client(dir, { users: [{ name: "gil", role: "guest" }] }).as("gil"));
    expect(more).toEqual([]);
    expect(reason).toMatch(/^1 contract file was not checked \(api\/payments\.json\): .+\.$/);
    expect(reason).not.toContain("*");
  });

  it("the home page counts them, and again when only a contract file changed", async () => {
    const dir = checkedShop();
    const c = client(dir);
    const warnings = async (): Promise<number> => (await ok(c.get("/api/home"))).projects[0].problems.warnings;
    const before = await warnings();
    change(dir, { id: "string" });
    expect(await warnings()).toBe(before + 2);
    change(dir, PAID);
    expect(await warnings()).toBe(before);
    fs.rmSync(path.join(dir, "schemas/order.json"));
    expect(await warnings()).toBe(before + 1);
  });

  it("the home page of a person who may not see all counts what they may see", () => {
    const dir = checkedShop();
    new Project(dir).edit((ws, sc) => {
      sc.tagGroups.push({ name: "Access", values: [{ name: "Secret", color: "#aabbcc" }] });
      updateElement(ws, sc, "app", { tags: { Access: "Secret" } });
    });
    const warnings = (inPart: boolean): number => {
      const project = new Project(dir);
      const drafts = new Drafts(project);
      const refSources = (): RefSources => refSourcesOf(project, drafts, new CommentStore(commentsPath(dir), { readOnly: true })) as RefSources;
      const seen = inPart ? { sight: sightOf(project, SECRET), person: null, refSources } : null;
      return projectCard({ id: "shop", name: "Shop", catalog: false, root: dir, inPart, load: () => ({ project, drafts, seen, contracts: () => projectCodeGate(project) }) }).card.problems.warnings;
    };
    const before = [warnings(false), warnings(true)];
    change(dir, { id: "string" });
    expect([warnings(false), warnings(true)]).toEqual([before[0]! + 2, before[1]! + 1]);
  });
});

describe("live calls and the example data", () => {
  const fields = (text: string): LiveShape["fields"] => (sampleShape(text) as { fields: Record<string, Record<string, string>> }).fields.sample!;
  const live = (response: string, request?: string): LiveShape[] => [
    { relationshipId: "app--payments", side: "response", fields: fields(response) },
    ...(request === undefined ? [] : [{ relationshipId: "app--payments", side: "request" as const, fields: fields(request) }]),
  ];
  const shop = (example: string): string => {
    const dir = payShop();
    put(dir, "app--payments", EXAMPLE_KEY, example);
    return dir;
  };
  const found = (dir: string, calls: LiveShape[]): Finding[] => of(run(dir, { live: calls }), "contract/live-shape");

  it("a call with other names or types at the top level is told, and no value of it", () => {
    const dir = shop('{"id": "p-1", "total": 3}');
    const [f, ...more] = found(dir, live('{"id": 7, "sum": 3, "ann@example.com": 1}'));
    expect(more).toEqual([]);
    expect(f).toMatchObject({ severity: "info", target: { type: "relationship", id: "app--payments" }, title: 'The last call of "App → Payments" does not look like its example data' });
    expect(f!.detail).toBe(
      'Compared with the answer. Only in the call: "sum" and 1 more. Only in the example data: "total". Of another type: "id". Only the names and types at the top level are compared. Correct the example data, or find out why the call is different.',
    );
  });

  it.each([
    ["the answer has the shape", '{"id": "a", "total": 1}', live('{"id": "b", "total": 2.5}', "{}")],
    ["the request has the shape", '{"id": "a"}', live('{"ok": true}', '{"id": "b"}')],
    ["null says nothing of the type", '{"id": "a", "total": null}', live('{"id": null, "total": 3}')],
    ["an empty list can be a list of anything", '[{"id": 1}]', live("[]")],
    ["what is deeper is not compared", '{"a": {"b": 1}}', live('{"a": {"c": "x"}}')],
  ])("nothing is said when %s", (_what, example, calls) => {
    expect(found(shop(example), calls)).toEqual([]);
  });

  it("a list and an object are not alike", () => {
    expect(found(shop('{"id": 1}'), live('[{"id": 1}]'))[0]!.detail).toContain("One of them is a list or a single value and the other one is not.");
  });

  it("is looked for only where there are calls, so nothing that was acknowledged is called stale without them", () => {
    const dir = shop('{"id": "p-1"}');
    acknowledge(dir, found(dir, live('{"sum": 1}')));
    expect(found(dir, live('{"sum": 1}'))[0]!.acknowledged).toBeDefined();
    expect(run(dir).stale).toEqual([]);
    expect(run(dir, { live: [] }).stale).toEqual([]);
    expect(run(dir, { live: live('{"id": "x"}') }).stale.map((s) => s.rule)).toEqual(["contract/live-shape"]);
    put(dir, "app--payments", EXAMPLE_KEY, null);
    expect(run(dir).stale).toEqual([]);
    expect(run(dir, { live: [] }).stale).toHaveLength(1);
  });
});
