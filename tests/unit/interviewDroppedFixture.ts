/**
 * A repository that changes a little at a time under an interview that is answered (COD-17), for the walk of
 * interview-dropped-walk.test.ts: each stored answer has to be on a card, in "Answers without a question", or one that an answer can
 * bring back. The last is asked of the plan itself (`broughtBack`), with other answers in place of those that can hide it, and never
 * of the module that makes the list.
 */

import { ModelError } from "../../src/core/modelEdits.js";
import { analyse, defaultState } from "../../src/import/analysis.js";
import { loadInterview } from "../../src/import/importStatus.js";
import { outcomesOf, planInterview, type InterviewInputs, type InterviewPlan } from "../../src/import/interview.js";
import { InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import { cardIds, familyOf, OTHER_SYSTEMS, PEOPLE } from "../../src/import/interviewFamilies.js";
import { knownBy, movedToSystems } from "../../src/import/interviewState.js";
import { openOnly } from "../../src/import/openOnly.js";
import { filledCard } from "../../src/shared/interviewOptions.js";
import { REJECTED_IN_REVIEW, type InterviewAnswer, type InterviewAnswerInput, type InterviewCard } from "../../src/shared/types.js";
import { Chance, placesOf, randomAnswer, randomFrom, Walk, type Repo } from "./interviewWalkFixture.js";

type Answers = Record<string, InterviewAnswer>;

// ---------------------------------------------------------------- the repository

const FOLDERS = [
  "api",
  "api/orders",
  "api/orders/impl",
  "api/payments",
  "api/controllers",
  "api/services",
  "web",
  "web/pages",
  "web/cart",
  "jobs",
  "jobs/nightly",
  "packages/ui",
  "packages/tax",
  "tools",
];
const FILES = ["one.js", "two.js", "three.js"];
const DEPENDENCIES = ["stripe", "twilio", "acme-tax-client", "acme-mail", "express"];
/** A setting of a compose service, or of the sample beside a package. */
const SETTINGS: Readonly<Record<string, string>> = {
  STRIPE_URL: "https://api.stripe.com/v1",
  RATES_URL: "https://rates.partner.example/today",
  LEDGER_URL: "${LEDGER_URL}",
  API_ADDRESS: "http://api:8080",
  WEB_ADDRESS: "http://web:8080",
};
const SERVICES = ["api", "web", "worker", "jobs"];
const OWNERS = ["/api/ @shop/api", "/web/ @shop/web", "/jobs/ @shop/jobs", "/api/orders/ @shop/orders", "* @shop/all", "/packages/ @shop/ui", "/api/"];

interface Service {
  build: string | null;
  settings: Set<string>;
  needs: Set<string>;
}

/** What the files are written from. */
export class Town {
  /** Source files, with the files each imports. */
  readonly files = new Map<string, Set<string>>();
  /** Folders with a package.json: whether it starts something and says what it is, and what it uses. */
  readonly packages = new Map<string, { starts: boolean; says: boolean; uses: Set<string> }>();
  readonly docker = new Set<string>();
  readonly services = new Map<string, Service>();
  readonly owners: string[] = [];
  /** Files that take a call from outside. */
  readonly hooks = new Set<string>();

  constructor(private readonly c: Chance) {
    for (let n = 0; n < 14; n++) this.#addFile();
    for (let n = 0; n < 3; n++) this.#package();
    for (let n = 0; n < 3; n++) this.#service();
    for (let n = 0; n < 6; n++) this.#import();
    for (let n = 0; n < 5; n++) this.#setting();
    for (let n = 0; n < 5; n++) this.#dependency();
    for (let n = 0; n < 2; n++) this.#owner();
    if (c.is(0.6)) this.#dockerfile();
  }

  #addFile(): string {
    const f = `${this.c.is(0.1) ? "" : `${this.c.one(FOLDERS)}/`}${this.c.one(FILES)}`;
    if (!this.files.has(f)) this.files.set(f, new Set());
    return `add ${f}`;
  }
  #removeFile(f: string): void {
    this.files.delete(f);
    this.hooks.delete(f);
    for (const to of this.files.values()) to.delete(f);
  }
  #dropFile(): string {
    const f = this.c.one([...this.files.keys()]);
    this.#removeFile(f);
    return `delete ${f}`;
  }
  /** A file with its imports, and those of it. */
  #moveFile(): string {
    const f = this.c.one([...this.files.keys()]);
    const to = `${this.c.one(FOLDERS)}/${this.c.one(FILES)}`;
    if (this.files.has(to)) return "nothing";
    const by = [...this.files].filter(([, x]) => x.has(f)).map(([x]) => x);
    const [imports, hook] = [this.files.get(f)!, this.hooks.has(f)];
    this.#removeFile(f);
    this.files.set(to, imports);
    for (const x of by) this.files.get(x)!.add(to);
    if (hook) this.hooks.add(to);
    return `move ${f} to ${to}`;
  }
  #dropFolder(): string {
    const at = this.c.one(FOLDERS);
    const inside = (p: string): boolean => p === at || p.startsWith(`${at}/`);
    for (const f of [...this.files.keys()]) if (inside(f)) this.#removeFile(f);
    for (const p of [...this.packages.keys()]) if (inside(p)) this.packages.delete(p);
    for (const p of [...this.docker]) if (inside(p)) this.docker.delete(p);
    return `delete the folder ${at}`;
  }
  #import(): string {
    const all = [...this.files.keys()];
    const [a, b] = [this.c.one(all), this.c.one(all)];
    if (a === b) return "nothing";
    const to = this.files.get(a)!;
    if (!to.delete(b)) to.add(b);
    return `import of ${b} in ${a}`;
  }
  #hook(): string {
    const f = this.c.one([...this.files.keys()]);
    if (!this.hooks.delete(f)) this.hooks.add(f);
    return `hook in ${f}`;
  }
  #package(): string {
    const at = this.c.one([".", ...FOLDERS]);
    if (!this.packages.delete(at)) this.packages.set(at, { starts: this.c.is(0.5), says: this.c.is(0.3), uses: new Set(this.c.some(DEPENDENCIES)) });
    return `package in ${at}`;
  }
  #dependency(): string {
    if (!this.packages.size) return this.#package();
    const at = this.c.one([...this.packages.keys()]);
    const p = this.packages.get(at)!;
    if (this.c.is(0.2)) p.starts = !p.starts;
    if (this.c.is(0.1)) p.says = !p.says;
    const d = this.c.one(DEPENDENCIES);
    if (!p.uses.delete(d)) p.uses.add(d);
    return `${d} in the package of ${at}`;
  }
  #dockerfile(): string {
    const at = this.c.one([".", ...FOLDERS]);
    if (!this.docker.delete(at)) this.docker.add(at);
    return `Dockerfile in ${at}`;
  }
  #service(): string {
    const name = this.c.one(SERVICES);
    if (this.services.has(name) && this.c.is(0.5)) this.services.delete(name);
    else
      this.services.set(name, {
        build: this.c.is(0.8) ? this.c.one([".", name, "api", "web", "jobs"]) : null,
        settings: this.services.get(name)?.settings ?? new Set(),
        needs: this.services.get(name)?.needs ?? new Set(),
      });
    return `service ${name}`;
  }
  #setting(): string {
    if (!this.services.size) return this.#service();
    const names = [...this.services.keys()];
    const [a, b] = [this.c.one(names), this.c.one(names)];
    if (this.c.is(0.3)) {
      const needs = this.services.get(a)!.needs;
      const to = this.c.one([...SERVICES, "db"]);
      if (!needs.delete(to) && to !== a) needs.add(to);
      return `${a} needs ${to}`;
    }
    const s = this.c.one(Object.keys(SETTINGS));
    // From one service to another as often as it comes or goes.
    const here = this.services.get(a)!.settings;
    if (!here.delete(s)) here.add(s);
    else if (this.c.is(0.5)) this.services.get(b)!.settings.add(s);
    return `setting ${s} of ${a}, ${b}`;
  }
  #owner(): string {
    const rule = this.c.one(OWNERS);
    const n = this.owners.indexOf(rule);
    if (n < 0) this.owners.push(rule);
    else this.owners.splice(n, 1);
    return `owner ${rule}`;
  }

  /** One small change. Returns what it was. */
  change(): string {
    if (this.files.size < 6) return this.#addFile();
    return this.c.one([
      () => this.#addFile(),
      () => this.#dropFile(),
      () => this.#moveFile(),
      () => this.#moveFile(),
      () => this.#dropFolder(),
      () => this.#import(),
      () => this.#import(),
      () => this.#hook(),
      () => this.#package(),
      () => this.#dependency(),
      () => this.#dockerfile(),
      () => this.#service(),
      () => this.#setting(),
      () => this.#setting(),
      () => this.#owner(),
    ])();
  }

  repo(): Repo {
    const out: Repo = {};
    const above = (f: string): string => "../".repeat(f.split("/").length - 1) || "./";
    for (const [f, to] of this.files)
      out[f] = [...[...to].map((x) => `require("${above(f)}${x.replace(/\.js$/, "")}");`), ...(this.hooks.has(f) ? ['app.post("/webhooks/partner", () => 1);'] : []), "exports.x = 1;", ""].join("\n");
    for (const [at, p] of this.packages) {
      const name = at === "." ? "whole" : at.replaceAll("/", "-");
      const text = {
        name,
        ...(p.says ? { description: `What ${name} does.` } : {}),
        ...(p.starts ? { scripts: { start: "node ." } } : {}),
        dependencies: Object.fromEntries([...p.uses].sort().map((d) => [d, "1"])),
      };
      out[at === "." ? "package.json" : `${at}/package.json`] = `${JSON.stringify(text, null, 2)}\n`;
    }
    for (const at of this.docker) out[at === "." ? "Dockerfile" : `${at}/Dockerfile`] = "FROM node:22\n";
    if (this.services.size) {
      const lines = ["services:"];
      for (const [name, s] of this.services) {
        lines.push(`  ${name}:`, s.build === null ? `    image: registry.example/${name}` : `    build: ${s.build === "." && name !== "web" ? "." : `./${s.build === "." ? "" : s.build}`}`);
        const needs = [...s.needs].filter((x) => x === "db" || this.services.has(x));
        if (needs.length) lines.push(`    depends_on: [${needs.join(", ")}]`);
        if (s.settings.size) lines.push("    environment:", ...[...s.settings].map((k) => `      ${k}: ${SETTINGS[k]}`));
      }
      lines.push("  db:", "    image: postgres:16", "");
      out["compose.yml"] = lines.join("\n");
    }
    if (this.owners.length) out.CODEOWNERS = `${this.owners.join("\n")}\n`;
    return out;
  }
}

// ---------------------------------------------------------------- what an answer can bring back

const shownBy = (p: InterviewPlan): string[] => p.sections.flatMap((s) => s.cards.map((c) => c.id));

/** The plan with other answers, nothing closed and every level looked at. */
function planWith(i: InterviewInputs, answers: Answers): InterviewPlan {
  const intake = { ...i.intake, depth: "c3" as const, mustNotOpen: [], scope: { ...i.intake.scope, exclude: [], include: [] } };
  const open = openOnly(i.evidence, intake);
  const file = { ...i.file, answers };
  const state = { ...defaultState(), outcomes: outcomesOf(file, open, i.model) };
  return planInterview({ ...i, intake, open, file, analysis: analyse(open, i.model, intake, state), levels: state.levels, ignore: [] });
}

/** The inputs once a draft of everything this plan proposes for step 2 is applied: a container for each part, with its code. */
function drafted(i: InterviewInputs, p: InterviewPlan, answers: Answers): InterviewInputs {
  const made = { ...i.file.made };
  const elements = [...i.model.elements];
  const parent = p.own.id;
  if (parent === null) return i;
  const adds = new Set(p.sections.flatMap((s) => s.cards.flatMap((c) => (c.state !== "inModel" && ["yes", "rename", "own", "one"].includes(answers[c.id]?.choice ?? "") ? [c.id] : []))));
  for (const [card, { object }] of p.proposals) {
    if (!adds.has(card) || object?.type !== "container" || !object.codePaths?.length) continue;
    const id = `draft-${elements.length}`;
    made[card] = id;
    elements.push({
      id,
      kind: "container",
      name: `${object.name} ${id}`,
      description: "",
      parent,
      external: false,
      codePaths: [...object.codePaths],
      technology: "",
      technologies: [],
      owner: "",
      shownOwner: "",
      archType: "",
      keyCode: [],
      linked: false,
    });
  }
  return { ...i, model: { ...i.model, elements }, file: { ...i.file, made, answers } };
}

type Reply = Pick<InterviewAnswer, "choice" | "values">;
/** What a question can be answered with, of the kinds that open others or take them away. null: as it is. */
type Replies = Partial<Record<string, (card: InterviewCard) => Reply | null>>;
const only = (choice: string, values?: InterviewAnswer["values"]) => (): Reply => ({ choice, ...(values ? { values } : {}) });
const allTicked = (card: InterviewCard, choice: string, field: string, list?: readonly { id: string }[]): Reply => {
  const f = card.choices.find((c) => c.key === choice)?.fields?.find((x) => x.key === field);
  const yes = f?.kind === "ticks" && Array.isArray(f.options) ? f.options.map((o) => o.id) : (list ?? []).map((o) => o.id);
  return { choice, values: { [field]: { yes, no: [] } } };
};
/** The n-th service stays, the others are the same as it. */
const keep =
  (n: number) =>
  (card: InterviewCard): Reply => {
    const f = card.choices.find((c) => c.key === "one")?.fields?.[0];
    const list = f?.kind === "pick" && Array.isArray(f.options) ? f.options : [];
    return list.length ? { choice: "one", values: { keep: list[n % list.length]!.id } } : { choice: "each" };
  };
const OUTSIDE: Replies = {
  "about:users": only("set", { who: { yes: [...Object.keys(PEOPLE), OTHER_SYSTEMS], no: [] } }),
  "c1:host": only("system"),
  "c1:var": only("system"),
  "c1:dep": only("system"),
  "c1:deps": (card) => allTicked(card, "some", "items"),
  "c2:from": only("yes"),
};
const WAYS: readonly Replies[] = [
  { ...OUTSIDE, "c1:system": only("yes"), "c2:shared": only("each"), "c2:part": only("yes"), "c2:root": only("one"), "c2:folder": only("own"), "c3:layers": only("apart"), "c3:part": only("yes") },
  {
    ...OUTSIDE,
    "c1:system": only("part"),
    "c2:shared": keep(0),
    "c2:part": only("no"),
    "c2:root": only("one"),
    "c2:folder": only("own"),
    "c3:layers": only("one", { name: "All of it" }),
    "c3:part": only("yes"),
  },
  { ...OUTSIDE, "c1:system": only("yes"), "c2:shared": keep(1), "c2:part": only("yes"), "c2:folder": only("own"), "c3:part": only("no") },
  { ...OUTSIDE, "c1:system": only("yes"), "c2:shared": keep(2), "c2:part": only("yes"), "c2:root": only("library"), "c2:folder": only("no"), "c3:layers": only("one", { name: "All of it" }) },
  { ...OUTSIDE, "c2:shared": only("each"), "c2:part": only("no"), "c2:folder": only("own") },
  { "c2:shared": keep(0), "c2:part": only("yes") },
];
const ROUNDS = 4;

/**
 * Answers that make parts of the ends of a line, or of the thing something is asked of, and of nothing else (`rest`: what the others
 * get). What `stored` has as the same as one of these stays so.
 */
function around(id: string, stored: Answers, rest: "stored" | "no"): Replies {
  const { object, from, to } = familyOf(id)?.parts ?? {};
  const level = id.slice(0, 3);
  const mine = new Set([object, ...[from, to].map((end) => end && `${level}${end}`), id]);
  const into = (x: string): boolean => {
    const which = stored[x]?.values?.which;
    return typeof which === "string" && ["same", "part"].includes(stored[x]?.choice ?? "") && (mine.has(which.replace(/^card:/, "")) || mine.has(`${level}${which}`));
  };
  const part =
    (yes: string) =>
    (card: InterviewCard): Reply | null =>
      mine.has(card.id) ? { choice: yes } : rest === "no" && !into(card.id) ? { choice: "no" } : null;
  return { ...OUTSIDE, "c1:system": only("yes"), "c2:shared": only("each"), "c2:part": part("yes"), "c2:folder": part("own"), "c3:part": part("yes"), "c3:layers": only("apart") };
}

/** Every card there is when these answers are given on top of `start`, one after another. `fill`: only where there is no answer. */
function* openedBy(i: InterviewInputs, start: Answers, replies: Replies, fill: boolean): Generator<string[]> {
  let answers = start;
  for (let n = 0; n < ROUNDS; n++) {
    const p = planWith(i, answers);
    // A scan takes some answers to the card that asks the same now.
    const { answers: left } = movedToSystems({ ...i.file, answers }, p, i.model);
    yield [...shownBy(p), ...Object.keys(answers).filter((id) => !Object.hasOwn(left, id))];
    if (n === ROUNDS - 1) yield shownBy(planWith(drafted(i, p, answers), answers));
    const next = { ...answers };
    for (const s of p.sections)
      for (const card of s.cards) {
        if (card.state === "inModel") continue; // it takes no answer
        const key = familyOf(card.id)?.family.key ?? "";
        const there = Object.hasOwn(answers, card.id) && answers[card.id]!.choice !== REJECTED_IN_REVIEW ? answers[card.id] : undefined;
        if (key === "c3:choose") next[card.id] = { ...allTicked(card, "set", "containers", s.lists["containers-with-code"]), by: null, at: "", of: card.of };
        const reply = key === "c3:choose" || (fill && there) ? null : replies[key]?.(card);
        if (reply) next[card.id] = { ...there, ...reply, by: null, at: there?.at ?? "", of: card.of };
      }
    if (JSON.stringify(next) === JSON.stringify(answers)) return void (yield shownBy(planWith(drafted(i, p, answers), answers)));
    answers = next;
  }
}

/** Answers that name things in rows, or say who uses the system: another answer to these would be about other things. */
const NAMES_THINGS = new Set(["standing", "c1:callers", "c2:root", "c3:layers", "c1:webhook", "about:users"]);

/** The same answer with nothing said in words: what is asked for only where it is empty is asked again. */
function withoutTexts(a: InterviewAnswer): InterviewAnswer {
  const cells = new Set(["about", "description", "technology"]);
  const values = Object.entries(a.values ?? {}).map(([k, v]) => {
    if (k === "rows" && Array.isArray(v)) return [k, v.map((row) => Object.fromEntries(Object.entries(row).filter(([cell]) => !cells.has(cell))))];
    return [k, cells.has(k) && typeof v === "string" ? "" : v];
  });
  return { ...a, ...(a.values ? { values: Object.fromEntries(values) } : {}) };
}

/** Which of these cards some answers can bring back, in the code and the model as they are. A card in the model takes no answer and keeps its own, as a save has it. */
export function broughtBack(i: InterviewInputs, ids: readonly string[]): Set<string> {
  const found = new Set<string>();
  const left = new Set(ids);
  const see = (shown: Iterable<string>): void => {
    for (const id of shown) if (left.delete(id)) found.add(id);
  };
  const stored = i.file.answers;
  for (const fill of [false, true]) for (const replies of WAYS) for (const shown of openedBy(i, stored, replies, fill)) if ((see(shown), !left.size)) return found;
  const cards = new Map(planWith(i, stored).sections.flatMap((x) => x.cards.map((card) => [card.id, card] as const)));
  const bare = Object.fromEntries(Object.entries(stored).map(([id, a]) => [id, cards.get(id)?.state === "inModel" ? a : withoutTexts(a)]));
  for (const id of [...left]) for (const start of [stored, bare]) for (const rest of ["stored", "no"] as const) for (const shown of openedBy(i, start, around(id, stored, rest), false)) see(shown);
  // On its own, with the answers that name things: what another answer took is free again.
  for (const id of [...left]) {
    const without = (keep: (x: string) => boolean): Answers => Object.fromEntries(Object.entries(stored).filter(([x]) => x === id || cards.get(x)?.state === "inModel" || keep(x)));
    search: for (const start of [without((x) => NAMES_THINGS.has(familyOf(x)?.family.key ?? "")), without(() => false)])
      for (const replies of WAYS)
        for (const shown of openedBy(i, start, replies, false)) {
          see(shown);
          if (found.has(id)) break search;
        }
  }
  // With another choice for one of the other answers, or without it.
  for (const other of left.size ? Object.keys(stored) : []) {
    if (cards.get(other)?.state === "inModel") continue;
    const { [other]: was, ...without } = stored;
    const [card, key] = [cards.get(other), familyOf(other)?.family.key ?? ""];
    const others = card && was ? WAYS.flatMap((w) => ((reply) => (reply ? [{ ...was, ...reply, of: card.of }] : []))(w[key]?.(card))) : [];
    const sets = [without, ...new Map(others.map((a) => [JSON.stringify(a), { ...without, [other]: a }])).values()];
    for (const answers of sets) see(shownBy(planWith(i, answers)).filter((id) => id !== other));
    if (!left.size) break;
  }
  return found;
}

/**
 * An answer about packages that still says something: what it decided is ticked on the card that asks about one of them now, or the scan
 * knows the package by what was said of it and asks about the system.
 */
function stillHolds(p: InterviewPlan, id: string, answers: Answers): boolean {
  const shown = new Set(shownBy(p));
  const known = (card: string): boolean => ((k) => k !== null && shown.has(cardIds.system(k.system)))(knownBy(card, answers[card]));
  const ticks = answers[id]?.values?.items;
  if (typeof ticks !== "object" || Array.isArray(ticks)) return known(id);
  const decided = new Set([...ticks.yes, ...ticks.no]);
  const asked = p.sections.flatMap((s) => s.cards.flatMap((c) => (c.id.startsWith("c1:deps:") ? filledCard(c, s.lists).choices.flatMap((x) => x.fields ?? []) : [])));
  return [...decided].some((x) => known(`c1:dep:${x}`)) || asked.some((f) => f.key === "items" && f.kind === "ticks" && Array.isArray(f.options) && f.options.some((o) => decided.has(o.id)));
}

// ---------------------------------------------------------------- the walk

/** Answers whatever is open, a page at a time, until nothing new is asked. */
function answerAll(w: Walk, c: Chance, repo: Repo, sections: (id: string) => boolean = () => true): void {
  const at = placesOf(repo);
  const tried = new Set<string>();
  for (;;) {
    const p = w.plan();
    const answers: Record<string, InterviewAnswerInput> = {};
    for (const s of p.sections) {
      if (s.state !== "open" || !sections(s.id)) continue;
      for (const card of s.cards) {
        if ((card.state !== "open" && card.state !== "changed") || tried.has(card.id)) continue;
        tried.add(card.id);
        const a = card.id === "about:depth" ? { choice: "c3", of: card.of } : card.id === "about:closed" || card.id === "about:exclude" ? null : randomAnswer(filledCard(card, s.lists), c, at);
        if (a) answers[card.id] = a;
      }
    }
    if (!Object.keys(answers).length) return;
    try {
      w.save({ answers });
    } catch {
      for (const [id, a] of Object.entries(answers))
        try {
          w.save({ answers: { [id]: a } });
        } catch {
          // Refused for what another answer said just now: it stays open.
        }
    }
  }
}

/** Makes the draft of a section and applies it. Nothing where there is none to make. */
function bring(w: Walk, section: string): boolean {
  try {
    w.bring(section);
    return true;
  } catch (e) {
    if (e instanceof InterviewBuildRefused || e instanceof ModelError) return false;
    throw e;
  }
}

export interface Stroll {
  steps: number;
  /** Stored answers in no card, over all steps: in the list, and brought back by an answer. */
  listed: number;
  back: number;
  /** An answer that is lost without a word. */
  lost: { step: number; change: string; id: string }[];
  /** One that is in the list and that an answer can bring back. */
  early: { step: number; change: string; id: string }[];
}

/**
 * Answers every question about a repository, brings the levels to main as far as `depth` says, and changes the code `steps` times.
 * `early`: also looks for what is listed too soon.
 */
export function stroll(
  parent: string,
  seed: number,
  steps: number,
  o: { early?: boolean; log?: (line: string) => void; at?: (step: number, inputs: InterviewInputs, plan: InterviewPlan) => void } = {},
): Stroll {
  const c = new Chance(randomFrom(seed));
  const town = new Town(c);
  let repo = town.repo();
  const w = new Walk(parent, repo);
  const depth = c.one([0, 1, 2, 2, 3, 3]);
  w.begin({ who: c.some(Object.keys(PEOPLE)) });
  answerAll(w, c, repo, (id) => id === "about" || id === "c1");
  bring(w, "c1");
  answerAll(w, c, repo);
  if (depth > 0) {
    bring(w, "c2");
    answerAll(w, c, repo);
  }
  if (depth > 1) {
    for (const s of w.plan().sections) if (s.id.startsWith("c3:")) bring(w, s.id);
    answerAll(w, c, repo);
  }
  const out: Stroll = { steps: 0, listed: 0, back: 0, lost: [], early: [] };
  for (let step = 1; step <= steps; step++) {
    const change = Array.from({ length: c.one([1, 1, 1, 2, 3]) }, () => town.change()).join("; ");
    const next = town.repo();
    w.change({
      ...Object.fromEntries(Object.keys(repo).flatMap((f) => (Object.hasOwn(next, f) ? [] : [[f, null]]))),
      ...Object.fromEntries(Object.entries(next).filter(([f, text]) => repo[f] !== text)),
    });
    repo = next;
    out.steps++;
    o.log?.(`${step}: ${change}`);
    const { plan, inputs } = loadInterview(w.main, w.drafts);
    if (!plan || !inputs) throw new Error(`no plan after ${change}`);
    o.at?.(step, inputs, plan);
    const shown = new Set(shownBy(plan));
    const listed = new Set(plan.dropped.flatMap((d) => [d.id, ...(d.also ?? [])]));
    out.listed += listed.size;
    // An answer that a card of the plan rests on, as it asks about one of its rows, is not lost.
    const rested = (id: string): boolean => [...shown].some((x) => x.startsWith(id.slice(0, 3)) && x.includes(`${id.slice(3)}#`));
    const silent = Object.keys(inputs.file.answers).filter(
      (id) => !shown.has(id) && !listed.has(id) && !rested(id) && !(id.startsWith("c1:dep") && stillHolds(planWith(inputs, inputs.file.answers), id, inputs.file.answers)),
    );
    const back = broughtBack(inputs, silent);
    out.back += back.size;
    out.lost.push(...silent.filter((id) => !back.has(id)).map((id) => ({ step, change, id })));
    if (o.early) out.early.push(...[...broughtBack(inputs, [...listed])].map((id) => ({ step, change, id })));
    if (c.is(0.15)) answerAll(w, c, repo);
    if (c.is(0.08)) bring(w, c.one(["c1", "c2", ...plan.sections.flatMap((s) => (s.id.startsWith("c3:") ? [s.id] : []))]));
  }
  return out;
}
