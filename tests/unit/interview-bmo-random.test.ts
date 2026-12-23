/** The import interview answered at random while BMO's stored answers say things about everything the page has and more (COD-17, Wave 15b): what goes onto the cards always fits a card, and dp's own questions have the same bytes without it. The seeds are fixed, so a failure repeats. */

import { describe, expect, it } from "vitest";
import { writeRun } from "../../src/assistant/interviewBmo.js";
import { parseImportFile } from "../../src/import/schema.js";
import { loadInterview, scanMark, type LoadedInterview } from "../../src/import/importStatus.js";
import type { InterviewPlan } from "../../src/import/interview.js";
import { optionsOf } from "../../src/shared/interviewOptions.js";
import type { ImportEvidence, ImportObject, ImportObjectType, ImportRelationship, InterviewSection, InterviewSuggestion } from "../../src/shared/types.js";
import { tmpDir } from "./helpers.js";
import { Chance, placesOf, randomFrom, REPOS, wander, Walk, type Repo } from "./interviewWalkFixture.js";

const NAMES = ["Warehouse", "Night shift", "支払い 2", 'The "new" one', "a > b # c", "Ledger: v2", "__proto__", "toString", "~about", "Billing"];
const LABELS = ["Asks for prices from", "Uses", "Sends parcels to"];

class Told extends Walk {
  readonly problems = new Set<string>();
  readonly seen = { suggestions: 0, found: 0 };
  readonly #told = new Set<string>();

  constructor(
    parent: string,
    private readonly repo: Repo,
    private readonly c: Chance,
  ) {
    super(parent, repo);
  }

  /** BMO answers about each section once it opens, and now and then again. */
  override plan(): InterviewPlan {
    this.main.reloadIfChanged();
    const plain = (): LoadedInterview => loadInterview(this.main, this.drafts, { bmo: false });
    const { plan } = plain();
    for (const s of plan!.sections) {
      if (s.state !== "open" || !s.level || s.id === "c3" || !this.c.is(this.#told.has(s.id) ? 0.01 : 1)) continue;
      this.#told.add(s.id);
      this.#answer(plan!, s);
    }
    const now = loadInterview(this.main, this.drafts);
    this.#look(now, plain());
    return now.plan!;
  }

  /** Something about most cards and things of main, under their name or another, and things and lines nobody has. */
  #answer(p: InterviewPlan, s: InterviewSection): void {
    const { c } = this;
    const { files, folders } = placesOf(this.repo);
    const evidence = (): ImportEvidence[] => (files.length && c.is(0.6) ? [{ kind: "file", path: c.one(files), lines: [1, 1] }] : []);
    const inside = (type: string) => (type === "component" && s.container ? { parent: s.container.id } : {});
    const objects = new Map<string, ImportObject>();
    const add = (id: string, type: ImportObjectType, name: string, more: Partial<ImportObject> = {}): void =>
      void objects.set(id, { id, type, name, description: c.one(["What it does.", "Another text."]), technologies: c.some(["Go", "HTTPS"]), evidence: evidence(), ...inside(type), ...more });
    for (const [n, card] of s.cards.entries()) {
      const o = p.proposals.get(card.id)?.object;
      if (!o || !c.is(0.7)) continue;
      const paths = s.id === "c1" || !c.is(0.7) ? [] : [...o.codePaths, ...c.some(folders)].slice(0, 3);
      add(`x-${n}`, o.type, c.is(0.7) && o.name.trim() ? o.name : c.one(NAMES), { ...(o.type === "system" ? { external: true } : {}), ...(paths.length ? { codePaths: paths } : {}), ...(c.is(0.2) ? { confidence: "low" as const } : {}) }); // prettier-ignore
    }
    for (const e of this.elements()) if (c.is(0.5)) add(e.id, e.kind as ImportObjectType, c.is(0.8) ? e.name : c.one(NAMES), e.kind === "component" ? { parent: e.parent! } : {});
    for (const name of c.some(NAMES, 1)) add(`n-${NAMES.indexOf(name)}`, s.id === "c1" ? c.one(["person", "system"] as const) : s.id === "c2" ? "container" : "component", name, files.length && c.is(0.3) ? { keyCode: [{ path: c.one(files) }] } : {}); // prettier-ignore
    const ids = [...objects.keys(), ...this.elements().map((e) => e.id)];
    const relationships = Array.from({ length: 20 }, (): ImportRelationship => ({
      source: c.one(ids),
      target: c.one(ids),
      description: c.one(LABELS),
      technologies: c.some(["gRPC"]),
      evidence: evidence(),
    }));
    const { file, errors } = parseImportFile(JSON.stringify({ schemaVersion: 1, level: s.level, objects: [...objects.values()], relationships }));
    if (!file) throw new Error(JSON.stringify(errors));
    writeRun(this.dir, s.id, { at: this.now(), by: "Ann", task: "import-level", template: "import-level@2.0.0", backend: null, model: null, scan: scanMark(this.dir), file });
  }

  #look(now: LoadedInterview, plain: LoadedInterview): void {
    const { suggestions, also, notes } = now.bmo!;
    const cards = new Map(now.plan!.sections.flatMap((s) => s.cards.map((card) => [card.id, { card, s }] as const)));
    const asked = new Set<string>();
    for (const x of suggestions) {
      const why = this.#misfit(x, cards.get(x.card));
      const place = JSON.stringify([x.card, x.choice, x.field, typeof x.value === "object" && "tick" in x.value ? x.value.tick : ""]);
      if (why || asked.has(place)) this.problems.add(`${why ?? "said twice"}: ${JSON.stringify(x)}`);
      asked.add(place);
    }
    const found = Object.values(now.inputs!.bmo?.found ?? {}).flat();
    for (const f of found) if (cards.get(f.id)?.card.state !== "open") this.problems.add(`${f.id} was found and is no open card`);
    for (const a of also) if (!cards.has(a.card)) this.problems.add(`files for ${a.card}, which is not there`);
    for (const n of notes) if (/cannot/.test(n.text)) this.problems.add(n.text);
    const mine = (l: LoadedInterview) => l.plan!.sections.map((s) => JSON.stringify([s.id, s.state, s.cards.filter((card) => !card.id.startsWith("bmo:")), s.lists]));
    if (mine(now).join() !== mine(plain).join()) this.problems.add("dp's own questions are other ones with BMO's");
    this.seen.suggestions += suggestions.length;
    this.seen.found += found.length;
  }

  /** Why a person could not take this suggestion where it stands. */
  #misfit(x: InterviewSuggestion, at: { card: InterviewSection["cards"][number]; s: InterviewSection } | undefined): string | null {
    if (!at) return "no such card";
    if (at.card.state === "inModel") return "the model has it";
    const choice = at.card.choices.find((o) => o.key === x.choice);
    if (x.choice !== undefined && !choice) return "no such choice";
    if (x.field === undefined) return choice ? null : "it says nothing";
    const own = at.card.fields.find((f) => f.key === x.field);
    const f = own ?? choice?.fields?.find((o) => o.key === x.field);
    if (!f) return "no such field";
    if (typeof x.value === "string") return f.kind === "text" && x.value.trim() && x.value.length <= f.max && x.value !== f.value ? null : "not a text for it";
    if (Array.isArray(x.value)) return f.kind === "keyCode" && x.value.length > 0 && x.value.length <= f.max ? null : "not files for it";
    const { value } = x;
    return value && (f.kind === "ticks" || f.kind === "pick") && optionsOf(f.options, at.s.lists).some((o) => o.id === value.tick) ? null : "not an option of it";
  }
}

describe("answered at random, with BMO's stored answers", () => {
  it.each(["a monorepo", "Go", "services from one build", "only ready-made images"])("%s", { timeout: 60_000 }, (name) => {
    const repo = REPOS[name]!;
    const w = new Told(tmpDir(), repo, new Chance(randomFrom(17)));
    expect(wander(w, repo, 1, { life: 1 }).answers).toBeGreaterThan(0);
    expect([...w.problems].slice(0, 5)).toEqual([]);
    expect(Math.min(w.seen.suggestions, w.seen.found)).toBeGreaterThan(0);
  });
});
