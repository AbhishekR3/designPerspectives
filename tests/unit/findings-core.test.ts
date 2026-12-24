/** Findings and acknowledgements, the core (Wave 6): the IDs, the stored form, renames and copies, broken connections, bottlenecks, what is hidden and what is stale. */
import { describe, expect, it } from "vitest";
import {
  ackProblems,
  ACKS_KEY,
  acksStoredCanonically,
  acksText,
  FINDING_ID,
  findingId,
  isAbout,
  readAcks,
  retargetAcks,
  ruleOf,
  targetHalf,
  writeAcks,
  type StoredAck,
} from "../../src/core/ackData.js";
import { acknowledgeFinding, cleanAckReason, clearAcknowledgement } from "../../src/core/acknowledgements.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { syncViews } from "../../src/core/diagrams.js";
import {
  BOTTLENECK_DEPENDENTS,
  bottlenecks,
  brokenConnections,
  canAcknowledge,
  checkLines,
  findingsResponse,
  finish,
  inGroup,
  type Found,
  type LineGroup,
  type ProducerResult,
} from "../../src/core/findings.js";
import { makeVariant } from "../../src/core/flows.js";
import { buildIndex, createElement, createRelationship, duplicateElement, ModelError, reslugElement, updateElement, withoutProperties } from "../../src/core/modelEdits.js";
import { errors } from "../../src/core/validate.js";
import { dumpWorkspace, emptyWorkspace, type Workspace } from "../../src/core/workspace.js";
import { RULE_IDS, RULES, type RuleId } from "../../src/shared/rules.js";
import { ACK_REASON_MAX, ACKS_PER_OBJECT, type ObjectTarget } from "../../src/shared/types.js";
import { demoWs } from "./helpers.js";

const element = (id: string): ObjectTarget => ({ type: "element", id });
const relationship = (id: string): ObjectTarget => ({ type: "relationship", id });
const diagram = (id: string): ObjectTarget => ({ type: "diagram", id });
const PROJECT: ObjectTarget = { type: "project" };
const DATE = "2026-12-23";
const MAINFRAME = "mainframe-banking-system";

/** A stored acknowledgement of a made-up finding of `rule` about `target`. */
const ack = (target: ObjectTarget, rule: RuleId = "code/path-missing", facts: string[] = ["src/a"], reason = "Known."): StoredAck => ({
  finding: findingId(rule, target, facts),
  reason,
  by: "Ann",
  date: DATE,
});

const found = (target: ObjectTarget, o: Partial<Found> = {}): Found => ({ rule: "code/path-missing", target, facts: ["src/a"], title: "t", detail: "d", evidence: [], line: "line", ...o });

const run = (ws: Workspace, results: ProducerResult[], hidden?: string[]) => finish(results, { workspace: ws, index: buildIndex(ws), hidden: hidden && new Set(hidden) });

/** The findings of the model alone, as the API answers them. */
const ofModel = (ws: Workspace, hidden?: string[]) => {
  const index = buildIndex(ws);
  return findingsResponse(finish([brokenConnections(ws, index), bottlenecks(index)], { workspace: ws, index, hidden: hidden && new Set(hidden) }), { workspace: ws, index });
};

describe("the ID of a finding", () => {
  it("is the rule and two halves, for every rule there is", () => {
    for (const rule of RULE_IDS) {
      const id = findingId(rule, PROJECT, []);
      expect(id, rule).toMatch(FINDING_ID);
      expect(ruleOf(id)).toBe(rule);
    }
  });

  it("is the same for the same rule, target and facts, and different when one of them is", () => {
    const id = findingId("code/path-missing", element("a"), ["src/a"]);
    expect(findingId("code/path-missing", element("a"), ["src/a"])).toBe(id);
    const others = [
      findingId("code/path-hidden", element("a"), ["src/a"]),
      findingId("code/path-missing", element("b"), ["src/a"]),
      findingId("code/path-missing", relationship("a"), ["src/a"]),
      findingId("code/path-missing", element("a"), ["src/b"]),
      findingId("code/path-missing", element("a"), []),
      findingId("code/path-missing", element("a"), ["src/a", ""]),
    ];
    expect(new Set([id, ...others]).size).toBe(others.length + 1);
    // The facts are a list: two facts are not one fact that holds both.
    expect(findingId("x/y", PROJECT, ["a", "b"])).not.toBe(findingId("x/y", PROJECT, ["a,b"]));
  });

  it("tells what it is about by its first half alone", () => {
    const id = findingId("structure/bottleneck", element("a"), []);
    expect(isAbout(id, element("a"))).toBe(true);
    expect(isAbout(id, element("b"))).toBe(false);
    expect(isAbout(id, relationship("a"))).toBe(false);
    expect(id).toContain(`:${targetHalf(element("a"))}-`);
  });

  it("gives a second finding with the same key an ID of its own, the same on every run", () => {
    const ws = demoWs();
    const twice = () => run(ws, [{ rules: ["code/path-missing"], found: [found(element("atm")), found(element("atm")), found(element("atm"))] }]).items.map((i) => i.finding.id);
    const ids = twice();
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe(findingId("code/path-missing", element("atm"), ["src/a"]));
    expect(twice()).toEqual(ids);
    for (const id of ids) expect(isAbout(id, element("atm"))).toBe(true);
  });
});

describe("the stored form", () => {
  it("keeps the order and the fields dp does not know, and writes the same bytes again", () => {
    const h: { properties?: Record<string, string> | null } = { properties: { note: "kept" } };
    const list = [{ ...ack(element("b")), ticket: { nr: 7 } }, ack(element("a"))];
    writeAcks(h, list);
    expect(readAcks(h)).toEqual(list);
    expect(acksStoredCanonically(h)).toBe(true);
    expect(Object.keys(JSON.parse(h.properties![ACKS_KEY]!)[0])).toEqual(["finding", "reason", "by", "date", "ticket"]);
    expect(acksText(readAcks(h))).toBe(h.properties![ACKS_KEY]);
    writeAcks(h, []);
    expect(h.properties).toEqual({ note: "kept" });
  });

  it("drops the properties when nothing is left in them", () => {
    const h = { properties: { [ACKS_KEY]: "[]" } };
    writeAcks(h, []);
    expect(h.properties).toBeNull();
  });

  it("reads what it can and says what is wrong, for a file edited by hand", () => {
    const good = ack(element("a"));
    const raw = JSON.stringify([good, good, 5, { finding: "nonsense", reason: " ", by: 3, date: "today" }]);
    expect(readAcks({ properties: { [ACKS_KEY]: raw } })).toEqual([good]);
    const problems = ackProblems(raw).join("\n");
    expect(problems).toContain("Two acknowledgements are of the same finding");
    expect(problems).toContain("Acknowledgement 3 is not an object.");
    for (const part of ["does not name a finding", "has no reason", "not a name", "no usable date"]) expect(problems).toContain(part);
    expect(ackProblems("{")).toHaveLength(1);
    expect(ackProblems("{}")).toHaveLength(1);
    expect(readAcks({ properties: { [ACKS_KEY]: "{" } })).toEqual([]);
    expect(ackProblems(JSON.stringify([good]))).toEqual([]);
    expect(ackProblems(undefined)).toEqual([]);
    expect(ackProblems(JSON.stringify([{ ...good, reason: "x".repeat(ACK_REASON_MAX + 1) }]))).toHaveLength(1);
    expect(ackProblems(JSON.stringify(Array.from({ length: ACKS_PER_OBJECT + 1 }, (_, i) => ack(element(`e${i}`)))))).toHaveLength(1);
  });

  it("is checked on elements, relationships, views and the workspace", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const bad = (o: { properties?: Record<string, string> | null }) => (o.properties = { ...(o.properties ?? {}), [ACKS_KEY]: "no" });
    const before = errors(ws, emptySidecar());
    bad(ws);
    bad(idx.el("atm"));
    bad(idx.rel("atm--mainframe-banking-system"));
    bad(ws.views.containerViews[0]!);
    bad(ws.views.dynamicViews[0]!);
    const added = errors(ws, emptySidecar()).filter((e) => !before.includes(e));
    expect(added).toHaveLength(5);
    for (const e of added) expect(e).toContain("dp.acks");
    expect(added[0]).toContain("The workspace");
  });
});

describe("acknowledging and clearing", () => {
  it("stores a reason on the element, relationship, diagram, flow or project the finding is about", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const targets = [PROJECT, element("atm"), relationship("atm--mainframe-banking-system"), diagram("containers-internet-banking-system"), diagram("flow-sign-in")];
    for (const t of targets) {
      const { finding } = ack(t);
      expect(acknowledgeFinding(ws, idx, t, { finding, reason: "  It is\r\nfine.  ", by: "Ann", date: DATE })).toEqual({ finding, reason: "It is\nfine.", by: "Ann", date: DATE });
    }
    expect(readAcks(ws)).toHaveLength(1);
    expect(readAcks(idx.el("atm"))).toHaveLength(1);
    expect(readAcks(ws.views.dynamicViews.find((v) => v.key === "flow-sign-in")!)).toHaveLength(1);
    expect(errors(ws, emptySidecar())).toEqual(errors(demoWs(), emptySidecar()));
    for (const t of targets) expect(clearAcknowledgement(ws, idx, ack(t).finding)).toEqual([t]);
    expect(dumpWorkspace(ws)).toBe(dumpWorkspace(demoWs()));
  });

  it("replaces an earlier one in its place, with its unknown fields, and leaves out who when that is not known", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const [a, b] = [ack(element("atm")), ack(element("atm"), "code/path-hidden")];
    writeAcks(idx.el("atm"), [{ ...a, ticket: "T-1" }, b]);
    acknowledgeFinding(ws, idx, element("atm"), { finding: a.finding, reason: "New words.", by: null, date: "2027-01-02" });
    expect(readAcks(idx.el("atm"))).toEqual([{ finding: a.finding, reason: "New words.", date: "2027-01-02", ticket: "T-1" }, b]);
  });

  it("makes the view of a diagram that was never laid out", () => {
    const ws = demoWs();
    const t = diagram("context-atm");
    acknowledgeFinding(ws, buildIndex(ws), t, { finding: ack(t).finding, reason: "Fine.", date: DATE });
    expect(readAcks(ws.views.systemContextViews.find((v) => v.key === "context-atm")!)).toHaveLength(1);
  });

  it("refuses no reason, too long a reason, a finding of something else, an unknown object and one too many", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const before = dumpWorkspace(ws);
    const t = element("atm");
    const { finding } = ack(t);
    const give = (o: object, target = t) => acknowledgeFinding(ws, idx, target, { finding, reason: "Fine.", date: DATE, ...o });
    for (const reason of ["", "  \n ", null, 5]) expect(() => give({ reason })).toThrow("needs a reason");
    expect(() => give({ reason: "x".repeat(ACK_REASON_MAX + 1) })).toThrow(`at most ${ACK_REASON_MAX}`);
    expect(() => give({}, element("database"))).toThrow("about something else");
    expect(() => give({ finding: "code/path-missing" })).toThrow("not the ID");
    expect(() => give({ date: "today" })).toThrow("needs a date");
    expect(() => give({ finding: ack(element("nope")).finding }, element("nope"))).toThrow(ModelError);
    expect(() => give({ finding: ack(diagram("code-atm")).finding }, diagram("code-atm"))).toThrow(ModelError);
    expect(dumpWorkspace(ws)).toBe(before);
    writeAcks(
      idx.el("atm"),
      Array.from({ length: ACKS_PER_OBJECT }, (_, i) => ack(t, "code/path-missing", [`src/${i}`])),
    );
    expect(() => give({})).toThrow(`at most ${ACKS_PER_OBJECT}`);
    expect(() => give({ finding: ack(t, "code/path-missing", ["src/3"]).finding })).not.toThrow();
  });

  it("a reason keeps its lines and tabs, and no other control character and none that changes the direction of text", () => {
    expect(cleanAckReason(" a\r\nb\tc\u001b[2Jd\u0000e\u009bf\u007f ")).toBe("a\nb\tc [2Jd e f");
    expect(cleanAckReason("fine\u202egnihton\u2028ok")).toBe("fine gnihton ok");
    expect(() => cleanAckReason("\u0000\u001b")).toThrow(ModelError);
  });

  it("never writes over a stored value it cannot read", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const el = idx.el("atm");
    const { finding } = ack(element("atm"));
    el.properties = { ...(el.properties ?? {}), [ACKS_KEY]: "not json" };
    expect(() => acknowledgeFinding(ws, idx, element("atm"), { finding, reason: "Fine.", date: DATE })).toThrow("cannot be used");
    expect(el.properties[ACKS_KEY]).toBe("not json");
    expect(retargetAcks(el, element("atm"), element("other"))).toBe(false);
    expect(el.properties[ACKS_KEY]).toBe("not json");
  });

  it("clears one from an object its ID was not made for, and says so when there is none", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const { finding } = ack(element("gone"));
    writeAcks(idx.el("atm"), [ack(element("gone")), ack(element("atm"))]);
    expect(clearAcknowledgement(ws, idx, finding)).toEqual([element("atm")]);
    expect(readAcks(idx.el("atm"))).toEqual([ack(element("atm"))]);
    expect(() => clearAcknowledgement(ws, idx, finding)).toThrow("not acknowledged");
  });
});

describe("renames and copies", () => {
  it("a new name changes no ID; a new element ID carries the element's, its relationships' and its diagrams' acknowledgements over", () => {
    const ws = demoWs();
    const sc = emptySidecar();
    syncViews(ws);
    const SYS = "internet-banking-system";
    const rel = `${SYS}--${MAINFRAME}`;
    const holders = [element(SYS), relationship(rel), diagram(`containers-${SYS}`), diagram(`context-${SYS}`)];
    const still = [PROJECT, element("atm"), diagram("flow-sign-in"), relationship("atm--mainframe-banking-system")];
    for (const t of [...holders, ...still]) acknowledgeFinding(ws, buildIndex(ws), t, { finding: ack(t).finding, reason: `See "${SYS}", which is fine.`, date: DATE });

    /** The demo's own acknowledgement on that system, of the loop it is in. */
    const loop = (id: string) => findingId("structure/cycle", element(id), ["system"]);
    updateElement(ws, sc, SYS, { name: "Online Banking" });
    expect(readAcks(buildIndex(ws).el(SYS)).map((a) => a.finding)).toEqual([loop(SYS), ack(element(SYS)).finding]);

    const now = reslugElement(ws, sc, SYS, "Online Banking");
    expect(now).toBe("online-banking");
    const idx = buildIndex(ws);
    const view = (key: string) =>
      Object.values(ws.views)
        .flatMap((l) => (Array.isArray(l) ? (l as { key: string }[]) : []))
        .find((v) => v.key === key) as { properties?: Record<string, string> };
    expect(readAcks(idx.el(now)).map((a) => a.finding)).toEqual([loop(now), ack(element(now)).finding]);
    expect(readAcks(idx.rel(`${now}--${MAINFRAME}`)).map((a) => a.finding)).toEqual([ack(relationship(`${now}--${MAINFRAME}`)).finding]);
    for (const p of ["containers", "context"]) expect(readAcks(view(`${p}-${now}`)).map((a) => a.finding)).toEqual([ack(diagram(`${p}-${now}`)).finding]);
    expect(readAcks(ws).map((a) => a.finding)).toEqual([ack(PROJECT).finding]);
    expect(readAcks(view("flow-sign-in")).map((a) => a.finding)).toEqual([ack(diagram("flow-sign-in")).finding]);
    expect(readAcks(idx.rel("atm--mainframe-banking-system")).map((a) => a.finding)).toEqual([ack(relationship("atm--mainframe-banking-system")).finding]);
  });

  it("the finding is still acknowledged after its element got a new ID", () => {
    const ws = demoWs();
    const before = ofModel(ws).findings[0]!;
    acknowledgeFinding(ws, buildIndex(ws), before.target, { finding: before.id, reason: "We know.", date: DATE });
    reslugElement(ws, emptySidecar(), MAINFRAME, "Core Bank");
    const after = ofModel(ws);
    expect(after.findings).toHaveLength(1);
    expect(after.findings[0]!.id).not.toBe(before.id);
    expect(after.findings[0]).toMatchObject({ target: element("core-bank"), acknowledged: { reason: "We know.", date: DATE } });
    expect(after.stale).toEqual([]);
  });

  it("a copied element and a flow variant carry none; an export can leave them all out", () => {
    const ws = demoWs();
    const sc = emptySidecar();
    for (const t of [PROJECT, element("atm"), relationship("atm--mainframe-banking-system"), diagram("flow-sign-in"), diagram("landscape")])
      acknowledgeFinding(ws, buildIndex(ws), t, { finding: ack(t).finding, reason: "Fine.", date: DATE });
    const copy = duplicateElement(ws, sc, "atm");
    expect(buildIndex(ws).el(copy).properties?.[ACKS_KEY]).toBeUndefined();
    const variant = makeVariant(ws, sc, "flow-sign-in", { label: "B", group: "Sign in", sourceLabel: "A" });
    expect(ws.views.dynamicViews.find((v) => v.key === variant)!.properties?.[ACKS_KEY]).toBeUndefined();
    expect(readAcks(buildIndex(ws).el("atm"))).toHaveLength(1);
    // The five above and the demo's own two.
    expect(dumpWorkspace(ws).split(ACKS_KEY)).toHaveLength(8);
    withoutProperties(ws, [ACKS_KEY]);
    expect(dumpWorkspace(ws)).not.toContain(ACKS_KEY);
  });
});

/** A model of software systems (and their containers and components, "sys/con/com"), people ("@ann") and lines ("a > b"). */
function model(boxes: string[], lines: string[]): Workspace {
  const ws = emptyWorkspace();
  const idOf = (path: string) => path.replace("@", "").split("/").join("-");
  for (const b of boxes) {
    const parts = b.split("/");
    const kind = b.startsWith("@") ? "person" : (["softwareSystem", "container", "component"] as const)[parts.length - 1]!;
    createElement(ws, { kind, id: idOf(b), name: parts.at(-1)!.replace("@", "").toUpperCase(), parentId: parts.length > 1 ? idOf(parts.slice(0, -1).join("/")) : null });
  }
  for (const l of lines) {
    const [from, to] = l.split(" > ").map((x) => idOf(x.trim()));
    createRelationship(ws, { sourceId: from!, destinationId: to!, description: `Uses ${l}` });
  }
  return ws;
}

describe("structural bottleneck candidates", () => {
  const targets = (ws: Workspace) => bottlenecks(buildIndex(ws)).found.map((f) => (f.target.type === "project" ? "" : f.target.id));
  const dependents = (f: Found) => f.evidence.flatMap((e) => (e.element === undefined ? [] : [e.element]));

  it("finds exactly the mainframe in the demo, with who depends on it, the chains, the rule and what it could not see", () => {
    const { rules, found: list } = bottlenecks(buildIndex(demoWs()));
    expect(rules).toEqual(["structure/bottleneck"]);
    expect(list).toHaveLength(1);
    const f = list[0]!;
    expect(f).toMatchObject({ rule: "structure/bottleneck", target: element(MAINFRAME), facts: [], title: 'Many parts depend on "Mainframe Banking System"' });
    expect(dependents(f)).toEqual(["api-application", "atm", "payment-network", "payments-service"]);
    // Counted by hand on the demo: the page and the mobile app (through the API), the web application (through the page), the
    // push notification service (through the mobile app) and the notification service (through that one).
    expect(f.evidence.some((e) => e.fact?.startsWith("5 more containers and software systems get to it only through others"))).toBe(true);
    expect(f.evidence.some((e) => e.fact?.includes(`${BOTTLENECK_DEPENDENTS} or more`))).toBe(true);
    expect(f.detail).toContain("suggested risk, not a proven bug");
    expect(f.couldNotCheck!.join(" ")).toMatch(/traffic.*copies.*Queues and caches.*chains/s);
    expect(RULES["structure/bottleneck"]).toMatchObject({ severity: "info", class: "heuristic" });
  });

  it("needs four different ones: three do not make a candidate, however many lines they have", () => {
    const three = ["a > hub", "b > hub", "c > hub"];
    expect(targets(model(["hub", "a", "b", "c", "d"], [...three, "hub > d"]))).toEqual([]);
    expect(targets(model(["hub", "a", "b", "c", "c/x", "c/y"], ["a > hub", "b > hub", "c/x > hub", "c/y > hub"]))).toEqual(["hub"]);
    expect(targets(model(["hub", "a", "b", "c", "c/x", "c/x/one", "c/x/two"], ["a > hub", "b > hub", "c/x > hub", "c/x/one > hub", "c/x/two > hub"]))).toEqual([]);
  });

  it("does not count people, nor a software system next to its own container", () => {
    expect(targets(model(["hub", "a", "b", "c", "@ann"], ["a > hub", "b > hub", "c > hub", "@ann > hub"]))).toEqual([]);
    const ws = model(["hub", "a", "b", "c", "c/x"], ["a > hub", "b > hub", "c > hub", "c/x > hub"]);
    expect(targets(ws)).toEqual([]);
    const more = model(["hub", "a", "b", "c", "c/x", "d"], ["a > hub", "b > hub", "c > hub", "c/x > hub", "d > hub"]);
    expect(dependents(bottlenecks(buildIndex(more)).found[0]!)).toEqual(["a", "b", "d", "c-x"]);
  });

  it("counts a line to a component for its container, never for the software system, and no line inside a container", () => {
    const boxes = ["s", "s/api", "s/api/one", "s/api/two", "a", "b", "c", "d"];
    const lines = ["a > s/api/one", "b > s/api/two", "c > s/api", "d > s/api/one", "s/api/one > s/api/two"];
    expect(targets(model(boxes, lines))).toEqual(["s-api"]);
    expect(targets(model(boxes, lines.slice(1)))).toEqual([]);
  });

  it("does not count a line between an element and what it is in (a file edited by hand may have one)", () => {
    const inside = ["s/a", "s/b", "s/c", "s/d"];
    const ws = model(
      ["s", "x", ...inside],
      [...inside, "x"].map((b) => (b === "x" ? "x > s" : `${b} > x`)),
    );
    for (const r of buildIndex(ws).relationships.values()) if (r.destinationId === "x") r.destinationId = "s";
    expect(targets(ws)).toEqual([]);
  });

  it("counts chains without going round in circles, and they do not decide", () => {
    const ws = model(["hub", "a", "b", "c", "d", "e", "f"], ["a > hub", "b > hub", "c > hub", "d > hub", "e > a", "f > e", "a > f", "hub > e"]);
    const [f] = bottlenecks(buildIndex(ws)).found;
    expect(f!.evidence.some((e) => e.fact?.startsWith("2 more containers and software systems get to it only through others"))).toBe(true);
    expect(targets(model(["hub", "a", "b", "c", "d"], ["a > hub", "b > a", "c > b", "d > c"]))).toEqual([]);
  });

  it("a model with too many lines: the candidates are the same, and the chains are not counted", () => {
    const idx = buildIndex(demoWs());
    const [whole, cut] = [bottlenecks(idx), bottlenecks(idx, { maxSteps: 1 })];
    expect(cut.found.map((f) => [f.target, f.facts, f.title])).toEqual(whole.found.map((f) => [f.target, f.facts, f.title]));
    expect(JSON.stringify(whole.found)).not.toContain("was not counted");
    expect(JSON.stringify(cut.found[0]!.evidence)).toContain("Who gets to it only through others was not counted: the model has too many lines");
  });

  it("stays acknowledged while who depends on it changes", () => {
    const ws = demoWs();
    const [f] = ofModel(ws).findings;
    acknowledgeFinding(ws, buildIndex(ws), f!.target, { finding: f!.id, reason: "One mainframe, by contract.", by: "Ann", date: DATE });
    createRelationship(ws, { sourceId: "notification-service", destinationId: MAINFRAME, description: "Asks for the customer's address" });
    const after = ofModel(ws);
    expect(after.findings[0]).toMatchObject({ id: f!.id, acknowledged: { reason: "One mainframe, by contract.", by: "Ann", date: DATE } });
    expect(after.findings[0]!.detail).toContain("5 containers and software systems have a line to it");
  });
});

describe("broken connections", () => {
  const broken = (ws: Workspace) => brokenConnections(ws, buildIndex(ws)).found;

  it("finds none in the demo", () => {
    expect(broken(demoWs())).toEqual([]);
  });

  it("a relationship with an end that is gone is an error with no line for dp check, and cannot be acknowledged", () => {
    const ws = demoWs();
    buildIndex(ws).rel("atm--mainframe-banking-system").destinationId = "gone";
    const list = broken(ws);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ rule: "connection/missing-end", target: relationship("atm--mainframe-banking-system"), facts: ["destination"], line: null });
    expect(list[0]!.evidence).toContainEqual({ element: "atm" });
    expect(list[0]!.title).toContain("ATM");
    // The model rules already report it, once.
    expect(errors(ws, emptySidecar()).filter((e) => e.includes("gone")).length).toBeGreaterThan(0);

    const [f] = run(ws, [brokenConnections(ws, buildIndex(ws))]).items;
    expect(f!.finding.severity).toBe("error");
    expect(canAcknowledge(f!.finding)).toBe(false);
    // One written by hand does not silence it, and is not called stale either.
    writeAcks(buildIndex(ws).rel("atm--mainframe-banking-system"), [{ finding: f!.finding.id, reason: "Quiet.", date: DATE }]);
    const again = run(ws, [brokenConnections(ws, buildIndex(ws))]);
    expect(again.items[0]!.finding.acknowledged).toBeUndefined();
    expect(again.stale).toEqual([]);
  });

  it("a flow step or a diagram that names a relationship that is gone is one error per view and relationship", () => {
    const ws = demoWs();
    const flow = ws.views.dynamicViews.find((v) => v.key === "flow-sign-in")!;
    flow.relationships[2]!.id = "gone--one";
    flow.relationships[3]!.id = "gone--one";
    ws.views.containerViews[0]!.relationships.push({ id: "gone--two" });
    const list = broken(ws);
    expect(list.map((f) => [f.rule, f.target, f.facts, f.line])).toEqual([
      ["connection/missing-step", diagram("containers-internet-banking-system"), ["gone--two"], null],
      ["connection/missing-step", diagram("flow-sign-in"), ["gone--one"], null],
    ]);
    expect(list[1]!.detail).toContain("Step 3, 4");
  });

  it("a stage that names an element that is gone is an information, by the stage's ID", () => {
    const ws = demoWs();
    const rel = "event-stream--data-warehouse";
    const r = buildIndex(ws).rel(rel);
    const stages = JSON.parse(r.properties!["dp.stages"]!) as { id: string; name: string; elementId?: string }[];
    stages[0]!.elementId = "gone";
    r.properties = { ...r.properties, "dp.stages": JSON.stringify(stages) };
    const list = broken(ws);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ rule: "connection/stage-element", target: relationship(rel), facts: [stages[0]!.id] });
    expect(list[0]!.evidence).toContainEqual({ fact: "Missing element: gone" });
    expect(list[0]!.line).toContain("(gone): the stage leads nowhere.");
    expect(RULES["connection/stage-element"].severity).toBe("info");
  });
});

describe("what the reader may not see", () => {
  const result = (...list: Found[]): ProducerResult[] => [{ rules: ["code/path-missing"], found: list }];
  const seen = (hidden: string[], ...list: Found[]) => run(demoWs(), result(...list), hidden).items.length;

  it("a finding is left out by its element, an ancestor, an end of its line, the element its diagram is about, or an element its evidence names", () => {
    const API = "api-application";
    for (const [hidden, f] of [
      [API, found(element(API))],
      ["internet-banking-system", found(element(API))],
      ["internet-banking-system", found(element("sign-in-controller"))],
      [MAINFRAME, found(relationship("atm--mainframe-banking-system"))],
      ["atm", found(relationship("atm--mainframe-banking-system"))],
      ["internet-banking-system", found(diagram("containers-internet-banking-system"))],
      ["internet-banking-system", found(diagram(`components-${API}`))],
      [MAINFRAME, found(diagram("connector-atm--mainframe-banking-system"))],
      ["atm", found(PROJECT, { evidence: [{ element: "atm" }] })],
      ["internet-banking-system", found(PROJECT, { evidence: [{ fact: "x" }, { element: "database" }] })],
    ] as [string, Found][]) {
      expect(seen([], f), JSON.stringify(f.target)).toBe(1);
      expect(seen([hidden], f), `${hidden}: ${JSON.stringify(f.target)}`).toBe(0);
      expect(seen(["sms-gateway"], f)).toBe(1);
    }
    expect(seen(["atm"], found(PROJECT), found(diagram("landscape")))).toBe(2);
  });

  it("a flow is left out by the element it is about", () => {
    const ws = demoWs();
    const v = ws.views.dynamicViews.find((x) => x.key === "flow-sign-in")!;
    v.elementId = "internet-banking-system";
    const one = result(found(diagram("flow-sign-in")));
    expect(run(ws, one).items).toHaveLength(1);
    expect(run(ws, one, ["internet-banking-system"]).items).toHaveLength(0);
  });

  it("a stale acknowledgement of a hidden object is left out too, and IDs are the same for every reader", () => {
    const ws = demoWs();
    writeAcks(buildIndex(ws).el("atm"), [ack(element("atm"), "code/path-missing", ["src/old"])]);
    const list = result(found(element("database")), found(element("sms-gateway")), found(element("sms-gateway")));
    const all = run(ws, list);
    expect(all.stale).toHaveLength(1);
    const some = run(ws, list, ["atm", "internet-banking-system"]);
    expect(some.stale).toEqual([]);
    expect(some.items.map((i) => i.finding.id)).toEqual(all.items.slice(1).map((i) => i.finding.id));
  });

  it("the bottleneck goes with a hidden dependent, whose name it shows", () => {
    expect(ofModel(demoWs(), ["atm"]).findings).toEqual([]);
    expect(ofModel(demoWs(), ["sms-gateway"]).findings).toHaveLength(1);
  });
});

describe("stale acknowledgements", () => {
  const T = element("atm");
  const setUp = (a: StoredAck = ack(T)) => {
    const ws = demoWs();
    writeAcks(buildIndex(ws).el("atm"), [a]);
    return ws;
  };

  it("one whose rule ran and whose finding is gone is stale, with its rule and target", () => {
    const ws = setUp();
    expect(run(ws, [{ rules: ["code/path-missing"], found: [] }]).stale).toEqual([{ ...ack(T), rule: "code/path-missing", target: T }]);
  });

  it("one whose finding is found, whose rule did not run, or whose finding was skipped is not", () => {
    const ws = setUp();
    expect(run(ws, [{ rules: ["code/path-missing"], found: [found(T)] }]).stale).toEqual([]);
    expect(run(ws, [{ rules: ["code/path-hidden"], found: [] }]).stale).toEqual([]);
    expect(run(ws, []).stale).toEqual([]);
    const notRun = run(ws, [{ rules: ["code/path-missing"], found: [], notRun: [{ rules: ["code/path-missing"], reason: "There is no code folder." }] }]);
    expect(notRun.stale).toEqual([]);
    expect(notRun.notChecked).toEqual([{ rules: ["code/path-missing"], reason: "There is no code folder." }]);
    expect(run(ws, [{ rules: ["code/path-missing"], found: [], skipped: [{ rule: "code/path-missing", target: T, facts: ["src/a"] }] }]).stale).toEqual([]);
    // Another finding of the same rule that was skipped says nothing about this one.
    expect(run(ws, [{ rules: ["code/path-missing"], found: [], skipped: [{ rule: "code/path-missing", target: T, facts: ["src/b"] }] }]).stale).toHaveLength(1);
  });

  it("one that stands on another object than its finding silences nothing and is stale, whatever ran", () => {
    const ws = demoWs();
    const idx = buildIndex(ws);
    const own = ack(element(MAINFRAME));
    const kept = readAcks(idx.el("atm"));
    writeAcks(idx.el("atm"), [...kept, own]);
    const at = (target: ObjectTarget) => ({ workspace: ws, index: idx, target });
    for (const results of [[{ rules: ["code/path-missing"], found: [found(element(MAINFRAME))] }], []] as ProducerResult[][]) {
      const r = finish(results, at(element(MAINFRAME)));
      expect(r.items.map((i) => i.finding.acknowledged)).toEqual(results.map(() => undefined));
      expect(r.stale.map((s) => [s.finding, s.target])).toEqual([[own.finding, element("atm")]]);
    }
    // Where it belongs, it counts.
    writeAcks(idx.el(MAINFRAME), [own]);
    const r = finish([{ rules: ["code/path-missing"], found: [found(element(MAINFRAME))] }], at(element(MAINFRAME)));
    expect(r.items.map((i) => i.finding.acknowledged?.reason)).toEqual(["Known."]);
  });

  it("one of a rule this version does not know is kept and never called stale", () => {
    const ws = setUp({ ...ack(T), finding: findingId("future/rule", T, []) });
    expect(ofModel(ws).stale).toEqual([]);
  });

  it("nothing is stale in a model that cannot be indexed, and with something hidden nothing is shown", () => {
    const ws = setUp();
    acknowledgeFinding(ws, buildIndex(ws), PROJECT, { finding: ack(PROJECT).finding, reason: "Fine.", date: DATE });
    const results: ProducerResult[] = [{ rules: ["code/path-missing"], found: [found(PROJECT)] }];
    const r = finish(results, { workspace: ws, index: null });
    expect(r.stale).toEqual([]);
    expect(r.items[0]!.finding.acknowledged?.reason).toBe("Fine.");
    expect(finish(results, { workspace: ws, index: null, hidden: new Set(["x"]) }).items).toEqual([]);
    expect(findingsResponse(r, { workspace: ws, index: null }).findings).toHaveLength(1);
  });
});

describe("the two orders", () => {
  it("the API sorts by severity, the target's name, the rule and the ID; dp check keeps the order found", () => {
    const ws = demoWs();
    const results: ProducerResult[] = [
      {
        rules: ["structure/bottleneck", "code/path-missing", "code/path-hidden", "connection/missing-end"],
        found: [
          found(element("atm"), { rule: "structure/bottleneck", line: "info 1" }),
          found(element("web-application"), { line: "warning 1" }),
          found(element("api-application"), { rule: "code/path-missing", line: "warning 2" }),
          found(element("api-application"), { rule: "code/path-hidden", line: "warning 3" }),
          found(relationship("atm--mainframe-banking-system"), { rule: "connection/missing-end", line: null }),
        ],
      },
    ];
    const index = buildIndex(ws);
    const r = finish(results, { workspace: ws, index });
    expect(findingsResponse(r, { workspace: ws, index }).findings.map((f) => f.rule)).toEqual([
      "connection/missing-end",
      "code/path-hidden",
      "code/path-missing",
      "code/path-missing",
      "structure/bottleneck",
    ]);
    expect(checkLines(r.items, "warning")).toEqual(["warning 1", "warning 2", "warning 3"]);
    expect(checkLines(r.items, "info")).toEqual(["info 1"]);
    expect(checkLines(r.items, "error")).toEqual([]);
  });

  it("a line that stands for several findings counts the open ones only, and goes when all are acknowledged", () => {
    const ws = demoWs();
    const group: LineGroup<string> = { lines: (open) => [`${open.length} unused: ${open.join(", ")}`] };
    const unused = (name: string) => found(PROJECT, { rule: "attachment/unused", facts: [name], line: inGroup(group, name) });
    const results: ProducerResult[] = [{ rules: ["attachment/unused", "code/path-missing"], found: [unused("a"), found(element("atm")), unused("b"), unused("c")] }];
    const lines = () => checkLines(run(ws, results).items, "warning");
    expect(lines()).toEqual(["3 unused: a, b, c", "line"]);
    const acknowledge = (name: string) => acknowledgeFinding(ws, buildIndex(ws), PROJECT, { finding: findingId("attachment/unused", PROJECT, [name]), reason: "Kept.", date: DATE });
    acknowledge("a");
    expect(lines()).toEqual(["line", "2 unused: b, c"]);
    acknowledge("b");
    acknowledge("c");
    expect(lines()).toEqual(["line"]);
  });
});
