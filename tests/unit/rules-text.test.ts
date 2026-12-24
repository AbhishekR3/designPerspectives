/** The Rules page's side of the rules (Wave 8): its order and addresses, what a switch, a severity and a limit ask of the server, the counts, and the links between rules and reference notes. */

import { beforeAll, describe, expect, it } from "vitest";
import { canSwitch, DEFAULT_RULES, RULE_IDS, ruleDef, ruleState, type RuleParam, type RulesSettings } from "../../src/shared/rules.js";
import type { Finding, FindingsResponse, ReferenceListResponse, ReferenceSummary } from "../../src/shared/types.js";
import {
  alsoInText,
  changedText,
  CHECKLIST_ONLY,
  CHECKLIST_RULES_LISTED,
  chooseSeverity,
  countByRule,
  countText,
  isChanged,
  keptText,
  limitRange,
  limitSaid,
  limitWords,
  NO_COUNT,
  notesOfRule,
  ofRule,
  otherNotChecked,
  OWN_RULES,
  PRESET_RULES,
  presetFoundText,
  presetsOnText,
  readLimit,
  ruleOfPage,
  rulesOfNote,
  rulesOnText,
  rulesPage,
  ruleTitle,
  setLimit,
  severityReason,
  startersHelp,
  staysText,
  stillChecking,
  switchRule,
  whyText,
} from "../../ui/src/common/rulesText.js";
import { noteAt, noteOfHash, noteOfPage, notePage, readNote } from "../../ui/src/pages/referenceRoute.js";

interface Place {
  hub: string | null;
  project: string | null;
  version: string;
  key: string | null;
  page: string | null;
  selection: string | null;
}
// Written for the page's build (imports with no file extension), so it is loaded by a path held in a variable (see save-shortcut.test.ts).
let leaves: (from: Place, to: Place, by?: "app" | "browser") => string[];
let placeOf: (href: string) => Place;
beforeAll(async () => {
  const registry = "../../ui/src/common/unsavedRegistry.js";
  ({ leaves, placeOf } = await import(registry));
});

const off: RulesSettings = { presets: [], overrides: {} };
const withRule = (rule: string, o: RulesSettings["overrides"][string], presets = DEFAULT_RULES.presets): RulesSettings => ({ presets, overrides: { [rule]: o } });
const dependents = ruleDef("structure/bottleneck").params![0]!;

describe("the page", () => {
  it("shows every rule exactly once", () => {
    const shown = [...PRESET_RULES.flatMap((p) => p.rules.filter((r) => !r.under).map((r) => r.id)), ...OWN_RULES.flatMap((g) => g.rules), ...CHECKLIST_RULES_LISTED, ...CHECKLIST_ONLY];
    expect([...shown].sort()).toEqual([...RULE_IDS].sort());
    expect(CHECKLIST_ONLY).toEqual(["model-errors", "unmapped"]);
  });

  it("has an address for itself and for each rule, slashes and all", () => {
    expect(rulesPage()).toBe("rules");
    expect(ruleOfPage("rules")).toBeNull();
    for (const r of RULE_IDS) expect(ruleOfPage(rulesPage(r))).toBe(r);
    for (const p of [null, "findings", "rulesets", "metrics/rules"]) expect(ruleOfPage(p)).toBeUndefined();
    expect(placeOf("http://127.0.0.1:1/#/d/landscape?p=rules%2Fc4%2Fline-technology").page).toBe("rules/c4/line-technology");
    expect(placeOf("http://127.0.0.1:1/#/rules/c4/line-technology?m=draft%3Ax")).toMatchObject({ page: "rules/c4/line-technology", version: "draft:x|", hub: null });
  });

  it("asks about a limit being typed when the page closes or another version is shown", () => {
    const at: Place = { hub: null, project: null, version: "main|", key: "landscape", page: "rules", selection: null };
    expect(leaves(at, { ...at, page: null })).toContain("page:rules");
    expect(leaves(at, { ...at, version: "draft:x|" })).toContain("page:rules");
    expect(leaves(at, at)).toEqual([]);
  });
});

describe("a change of a rule", () => {
  it("is one of its own only when its presets, or dp, say otherwise", () => {
    expect(switchRule(DEFAULT_RULES, "labels", false)).toEqual({ off: true });
    expect(switchRule(withRule("labels", { off: true }), "labels", true)).toEqual({ off: null });
    expect(switchRule(off, "labels", true)).toEqual({ off: false });
    expect(switchRule(withRule("labels", { off: false }, []), "labels", false)).toEqual({ off: null });
    // Switched off by itself, then its preset too: on again is a change of its own.
    expect(switchRule(withRule("labels", { off: true }, []), "labels", true)).toEqual({ off: false });
    expect(switchRule(DEFAULT_RULES, "code/path-missing", false)).toEqual({ off: true });
    expect(switchRule(withRule("code/path-missing", { off: true }), "code/path-missing", true)).toEqual({ off: null });
    expect(switchRule(DEFAULT_RULES, "people", true)).toEqual({ off: false });
  });

  it("ends where it was asked to, for every rule that has a switch and every start", () => {
    for (const rule of RULE_IDS.filter(canSwitch))
      for (const presets of [[], [...DEFAULT_RULES.presets]])
        for (const start of [undefined, true, false])
          for (const on of [true, false]) {
            const settings: RulesSettings = { presets, overrides: start === undefined ? {} : { [rule]: { off: start } } };
            const { off: next } = switchRule(settings, rule, on);
            const after: RulesSettings = { presets, overrides: next === null || next === undefined ? {} : { [rule]: { off: next } } };
            expect(ruleState(after, rule).on, `${rule} ${String(start)} ${on}`).toBe(on);
          }
  });

  it("goes back to dp's own severity and limit instead of storing them", () => {
    expect(chooseSeverity("labels", "error")).toEqual({ severity: "error" });
    expect(chooseSeverity("labels", "warning")).toEqual({ severity: null });
    expect(setLimit(dependents, 6)).toEqual({ params: { dependents: 6 } });
    expect(setLimit(dependents, 4)).toEqual({ params: { dependents: null } });
  });

  it("is seen, and said to outlast the switch of a preset", () => {
    expect(isChanged(DEFAULT_RULES, "labels")).toBe(false);
    expect(isChanged(withRule("labels", { params: {} }), "labels")).toBe(false);
    for (const o of [{ off: false }, { severity: "info" as const }, { params: { x: 1 } }]) expect(isChanged(withRule("labels", o), "labels")).toBe(true);
    expect(keptText(DEFAULT_RULES, "c4-basics")).toBeNull();
    expect(keptText(withRule("labels", { off: true }), "c4-basics")).toBe("1 of its rules has a change of its own. Switching the preset keeps it.");
    expect(keptText(withRule("people", { off: false }), "c4-basics")).toBeNull();
  });
});

describe("the words", () => {
  it("say why a rule is on or off", () => {
    expect(whyText(DEFAULT_RULES, "labels")).toBe("On with “C4 basics”.");
    expect(whyText(off, "labels")).toBe("Off: “C4 basics” is off.");
    expect(whyText(withRule("labels", { off: true }), "labels")).toBe("This rule alone is switched off: “C4 basics” is on.");
    expect(whyText(withRule("labels", { off: false }, []), "labels")).toBe("This rule alone is switched on: “C4 basics” is off.");
    expect(whyText(DEFAULT_RULES, "code/path-missing")).toBe("One of dp's own checks: on until it is switched off.");
    expect(whyText(withRule("code/path-missing", { off: true }), "code/path-missing")).toBe("Switched off.");
    expect(whyText(DEFAULT_RULES, "people")).toContain("Off until it is switched on.");
    expect(whyText(withRule("people", { off: false }), "people")).toBe("Switched on.");
    expect(whyText(DEFAULT_RULES, "data/check-skipped")).toBe(`On and off with “${ruleTitle("data/sensitive-delete")}”.`);
    expect(whyText(DEFAULT_RULES, "connection/missing-end")).toBe(ruleDef("connection/missing-end").fixed);
    expect(whyText(DEFAULT_RULES, "unmapped")).toBe(ruleDef("unmapped").checklistOnly);
  });

  it("say what an undo changed: a preset, a rule, a severity or a limit, and nothing where only the storage differs", () => {
    expect(changedText(DEFAULT_RULES, off)).toBe("C4 basics is off.");
    expect(changedText(off, DEFAULT_RULES)).toBe("C4 basics is on.");
    expect(changedText(DEFAULT_RULES, withRule("labels", { off: true }))).toBe("Every line says what flows: off.");
    expect(changedText(withRule("labels", { off: true, severity: "error" }), DEFAULT_RULES)).toBe("Every line says what flows: on, Warning.");
    expect(changedText(withRule("structure/bottleneck", { params: { dependents: 7 } }), DEFAULT_RULES)).toBe("Bottleneck candidates: Others with a line to it, from 4.");
    expect(changedText(DEFAULT_RULES, { ...DEFAULT_RULES })).toBeNull();
    expect(changedText(DEFAULT_RULES, withRule("labels", { off: false }))).toBeNull();
    const many: RulesSettings = { presets: DEFAULT_RULES.presets, overrides: Object.fromEntries(["people", "containers", "flows", "scan"].map((r) => [r, { off: false }])) };
    expect(changedText(DEFAULT_RULES, many)).toBe("Several rules changed.");
  });

  it("say why a severity cannot be chosen", () => {
    expect(severityReason("labels")).toBeNull();
    expect(severityReason("structure/bottleneck")).toBe("A guess stays a suggestion.");
    expect(severityReason("connection/missing-end")).toBe("This cannot be changed.");
  });

  it("name a rule this dp does not know by its ID", () => {
    expect(ruleTitle("labels")).toBe("Every line says what flows");
    expect(ruleTitle("a/newer-rule")).toBe("a/newer-rule");
    expect(ruleTitle("constructor")).toBe("constructor");
  });
});

describe("a preset", () => {
  const SHARED = "data/shared-database";
  const presets = (...on: string[]): RulesSettings => ({ presets: on, overrides: {} });

  it("is named when it is on, and says how many of its rules are where its switch does not", () => {
    expect(presetsOnText(DEFAULT_RULES)).toBe("On now: C4 basics.");
    expect(presetsOnText(presets("c4-basics", "data", "a-newer-one"))).toBe("On now: C4 basics, Data.");
    expect(presetsOnText(off)).toBe("None is on now.");
    expect(rulesOnText(presets("data"), "data")).toBeNull();
    expect(rulesOnText(off, "data")).toBe("3 rules");
    expect(rulesOnText(presets("microservices"), "data")).toBe("1 of 3 rules on");
    expect(rulesOnText(withRule(SHARED, { off: true }, ["data"]), "data")).toBe("2 of 3 rules on");
    // All of them on one by one: the switch says off, so it is said.
    const each: RulesSettings = { presets: [], overrides: { "runtime/event-loop": { off: false }, "runtime/unread-topic": { off: false } } };
    expect(rulesOnText(each, "event-driven")).toBe("2 of 2 rules on");
  });

  it("shares a rule with another one: the rule is on while one of them is, and each says so", () => {
    expect(alsoInText(SHARED, "data")).toBe("also in Microservices");
    expect(alsoInText("labels", "c4-basics")).toBeNull();
    expect(whyText(presets("microservices"), SHARED)).toBe("On with “Microservices”. It is in “Data” too, which is off.");
    expect(whyText(presets("data", "microservices"), SHARED)).toBe("On with “Data” and “Microservices”.");
    expect(whyText(off, SHARED)).toBe("Off: “Data” and “Microservices” are off.");
    expect(staysText(presets("data", "microservices"), "data")).toBe("“A database belongs to one container” stays on with “Microservices”.");
    expect(staysText(presets("data"), "data")).toBeNull();
    expect(staysText(withRule(SHARED, { off: true }, ["data", "microservices"]), "data")).toBeNull();
  });

  it("counts what its rules that are on found, and never reads as clean when one could not be checked", () => {
    const count = (open: number, notChecked: string[] = []) => ({ open, acknowledged: 0, stale: 0, notChecked });
    const counts = new Map([
      ["data/several-writers", count(2)],
      [SHARED, count(1)],
      ["data/sensitive-readers", count(0, ["No letters."])],
    ]);
    expect(presetFoundText(counts, presets("data"), "data")).toBe("3 open findings, not all checked");
    expect(presetFoundText(counts, presets("microservices"), "microservices")).toBe("1 open finding");
    expect(presetFoundText(counts, withRule("data/sensitive-readers", { off: true }, ["data"]), "data")).toBe("3 open findings");
    expect(presetFoundText(new Map(), presets("data"), "data")).toBe("0 open findings");
  });
});

describe("a limit", () => {
  const words: RuleParam = { id: "names", kind: "list", label: "Names", hint: "", default: ["Manager"] };
  const group: RuleParam = { id: "group", kind: "tagGroup", label: "Layers", hint: "", default: "" };

  it("is read from what was typed, or refused in words", () => {
    expect(readLimit(dependents, " 7 ")).toEqual({ value: 7 });
    for (const t of ["", "1", "1001", "4.5", "-3", "1e3", "many"]) expect(readLimit(dependents, t), t).toEqual({ problem: "A whole number from 2 to 1000." });
    expect(readLimit(words, " Manager, manager,, Entity Engine ,")).toEqual({ value: ["Manager", "Entity Engine"] });
    expect(readLimit(words, " ")).toEqual({ value: [] });
    expect(readLimit(group, "Layer")).toEqual({ value: "Layer" });
  });

  it("is said in words, also when nothing is chosen", () => {
    expect(limitWords(dependents, 4)).toBe("4");
    expect(limitWords(words, ["A", "B"])).toBe("A, B");
    expect(limitWords(words, [])).toBe("None");
    expect(limitWords(group, "")).toBe("None chosen");
    expect(setLimit(words, ["Manager"])).toEqual({ params: { names: null } });
    expect(limitSaid(dependents, 4)).toBe("Others with a line to it, from 4");
    expect(limitSaid(words, ["A", "B"])).toBe("Names: A, B");
    expect(limitSaid(group, "")).toBe("Layers: None chosen");
  });

  it("says what it takes: dp's own value, and where a tag group is made when there is none", () => {
    expect(limitRange(dependents, 0)).toBe("From 2 to 1000. dp's own: 4.");
    expect(limitRange(words, 0)).toBe("Words, with commas between them. dp's own: Manager.");
    expect(limitRange(group, 2)).toBe("");
    expect(limitRange(group, 0)).toBe("This model has no tag group yet: make one with “New tag group” in the sidebar.");
  });
});

describe("the findings of a rule", () => {
  const finding = (rule: string, id: string, acknowledged = false): Finding => ({
    id: `${rule}:${id}`,
    rule,
    target: { type: "element", id },
    severity: "warning",
    class: "computed",
    outcome: "found",
    title: "t",
    detail: "d",
    evidence: [],
    ...(acknowledged ? { acknowledged: { reason: "fine", date: "2026-12-24" } } : {}),
  });
  const all: FindingsResponse = {
    findings: [finding("labels", "a"), finding("labels", "b", true), finding("technology", "a")],
    more: [{ rule: "labels", severity: "warning", targets: [{ type: "element", id: "c" }] }],
    stale: [{ finding: "technology:x", rule: "technology", target: { type: "element", id: "a" }, reason: "r", date: "2026-12-24" }],
    notChecked: [{ rules: ["code/unmapped", "code/path-missing"], reason: "No code folder." }],
  };

  it("are counted, those not listed in full as well, and a check that did not run never reads as clean", () => {
    const counts = countByRule(all);
    expect(counts.get("labels")).toEqual({ open: 2, acknowledged: 1, stale: 0, notChecked: [] });
    expect(counts.get("technology")).toEqual({ open: 1, acknowledged: 0, stale: 1, notChecked: [] });
    expect(countText(counts.get("labels")!)).toBe("2 open, 1 acknowledged");
    expect(countText(counts.get("code/unmapped")!)).toBe("Not checked");
    expect(countText({ ...counts.get("labels")!, notChecked: ["x"] })).toBe("2 open, 1 acknowledged, not all checked");
    expect(countText(NO_COUNT)).toBe("Nothing found");
  });

  it("are still to come for a rule that was switched on, or given another limit, after they were asked for", () => {
    const now = DEFAULT_RULES;
    expect(stillChecking(null, now, "labels")).toBe(true);
    expect(stillChecking(now, now, "labels")).toBe(false);
    expect(stillChecking(off, now, "labels")).toBe(true);
    // Another rule was switched on meanwhile, or this one is more serious now: what was found of this one still holds.
    expect(stillChecking(now, withRule("scan", { off: false }), "labels")).toBe(false);
    expect(stillChecking(now, withRule("scan", { off: false }), "scan")).toBe(true);
    expect(stillChecking(now, withRule("labels", { severity: "error" }), "labels")).toBe(false);
    expect(stillChecking(now, withRule("structure/bottleneck", { params: { dependents: 2 } }), "structure/bottleneck")).toBe(true);
  });

  it("do not hide what was not checked when it is about no rule on the page: a mistyped preset, or a rule of a newer dp", () => {
    expect(otherNotChecked(all)).toEqual([]);
    const notChecked = [...all.notChecked, { rules: [], reason: "A mistyped preset." }, { rules: ["c9/new"], reason: "A rule of a newer dp." }];
    expect(otherNotChecked({ ...all, notChecked })).toEqual(["A mistyped preset.", "A rule of a newer dp."]);
  });

  it("are the rule's part of the answer", () => {
    expect(ofRule(all, "labels")).toEqual({ findings: all.findings.slice(0, 2), more: all.more, stale: [], notChecked: [] });
    expect(ofRule(all, "code/unmapped")).toEqual({ findings: [], stale: [], notChecked: all.notChecked });
  });
});

describe("reference notes", () => {
  const note = (slug: string, o: Partial<ReferenceSummary> = {}): ReferenceSummary => ({
    slug,
    title: slug,
    kind: "anti-pattern",
    tags: [],
    characteristics: [],
    rules: [],
    sources: [],
    check: false,
    summary: "",
    scope: "project",
    ...o,
  });

  it("belong to a rule they name; a hub's note that the project replaced does not count", () => {
    const entries = [note("a"), note("b", { rules: ["labels"] }), note("b", { rules: ["labels"], scope: "hub", overridden: true })];
    expect(notesOfRule(entries, "labels")).toEqual([entries[1]]);
    expect(notesOfRule(entries, "technology")).toEqual([]);
  });

  it("put the note a rule names itself first, and offer the starters only where one is about the rule", () => {
    const list = (added: number): ReferenceListResponse => ({ entries: [], starters: { total: 15, added }, canEdit: true, canEditHub: false, inHub: false });
    for (const rule of RULE_IDS) {
      const { reference } = ruleDef(rule);
      if (reference) expect(notesOfRule([note("z", { rules: [rule] }), note(reference)], rule).map((n) => n.slug)).toEqual([reference, "z"]);
      expect(startersHelp(list(0), rule)).toBe(!!reference);
      expect(startersHelp(list(15), rule)).toBe(false);
    }
  });

  it("list their rules by title, and keep a name this dp does not know", () => {
    expect(rulesOfNote(note("a", { rules: ["technology", "labels", "a/newer-rule"] }))).toEqual({ known: ["technology", "labels"], unknown: ["a/newer-rule"] });
  });

  it("have an address each, in a project and on the hub's own page", () => {
    expect(notePage(null)).toBe("reference");
    expect(noteOfPage("reference")).toBeNull();
    expect(noteOfPage(notePage("cqrs"))).toBe("cqrs");
    for (const p of [null, "references", "notes"]) expect(noteOfPage(p)).toBeUndefined();
    expect(readNote(noteAt({ slug: "cqrs" }))).toEqual({ slug: "cqrs", hub: false });
    expect(readNote(noteAt({ slug: "cqrs", overridden: true }))).toEqual({ slug: "cqrs", hub: true });
    expect(readNote("hub")).toEqual({ slug: "hub", hub: false });
    expect(noteOfHash("#/reference")).toBeNull();
    expect(noteOfHash("#/reference/")).toBeNull();
    expect(noteOfHash("#/reference/cqrs?x=1")).toBe("cqrs");
    expect(noteOfHash("#/reference/100%")).toBe("100%");
    expect(noteOfHash("#/home")).toBeNull();
    // Another note of the hub's page is another place, so an unsaved note is asked about.
    expect(leaves(placeOf("http://127.0.0.1:1/#/reference/a"), placeOf("http://127.0.0.1:1/#/reference/b"))).toEqual(["*"]);
  });
});
