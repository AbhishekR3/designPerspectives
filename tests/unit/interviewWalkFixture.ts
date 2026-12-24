/** A project on disk that is interviewed as a person does it: scan, answer, build, apply, and edits of main in between. Also repositories of very different kinds, and a person who answers at random (from a seed). No plan and no evidence is made by hand here. */

import fs from "node:fs";
import path from "node:path";
import { checkProject, type CheckResult } from "../../src/core/cliReports.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { ownFolderTest, withoutOwnFolders } from "../../src/core/codeView.js";
import { projectCodeGate } from "../../src/assistant/fileGate.js";
import type { Sidecar } from "../../src/core/designPerspectivesFile.js";
import { Drafts } from "../../src/core/drafts.js";
import { deleteElement, deleteRelationship, linkCatalog, moveElement, storedCodePaths, storedKeyCode, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import type { Element, Relationship, Workspace } from "../../src/core/workspace.js";
import { loadInterview, reopenCards, saveInterview, scanProject } from "../../src/import/importStatus.js";
import { buildInterviewDraft, InterviewBuildRefused } from "../../src/import/interviewBuild.js";
import type { InterviewPlan } from "../../src/import/interview.js";
import { cardIds, familyOf, rowCard } from "../../src/import/interviewFamilies.js";
import { readInterview, type InterviewFile } from "../../src/import/interviewState.js";
import { TEXTS } from "../../src/import/interviewTexts.js";
import { readImportFile, readReview, setDecision } from "../../src/import/review.js";
import { filledCard } from "../../src/shared/interviewOptions.js";
import { KEY_CODE_MAX } from "../../src/shared/types.js";
import type {
  FilledCard,
  FilledField,
  ImportFile,
  InterviewAnswer,
  InterviewAnswerInput,
  InterviewBuildResult,
  InterviewCard,
  InterviewSaveResult,
  InterviewSection,
  InterviewValue,
  ReviewItem,
} from "../../src/shared/types.js";

export type Repo = Record<string, string>;

/** Writes files, and takes away those with null. */
export function put(dir: string, files: Record<string, string | null>): void {
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(dir, rel);
    if (text === null) fs.rmSync(p, { recursive: true, force: true });
    else {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    }
  }
}

/** Every file below `architecture/` with its bytes: what a build that failed must not have changed. */
export function modelFiles(dir: string): Record<string, string> {
  const at = path.join(dir, "architecture");
  return Object.fromEntries(
    fs
      .readdirSync(at, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name))
      .sort()
      .map((p) => [path.relative(at, p), fs.readFileSync(p, "utf-8")]),
  );
}

export class Walk {
  readonly main: Project;
  readonly drafts: Drafts;
  #minute = 0;

  readonly dir: string;

  /** `parent`: an empty folder. The project is made in "tea-shop" there, since dp proposes the name of the folder, and scanned, with no answer yet. */
  constructor(parent: string, repo: Repo, o: { name?: string; model?: (ws: Workspace, main: Project) => void } = {}) {
    const dir = (this.dir = path.join(parent, "tea-shop"));
    fs.mkdirSync(dir);
    put(dir, repo);
    initProject(dir, { name: o.name ?? "Shop" });
    this.main = new Project(dir);
    this.drafts = new Drafts(this.main);
    if (o.model) this.main.edit((ws) => o.model!(ws, this.main));
    this.scan();
  }

  /** The time of the next answer: a minute after the last. */
  now(): string {
    return new Date(Date.UTC(2026, 11, 23, 9, this.#minute++)).toISOString();
  }

  /** As the "Scan" button does it. */
  scan(): this {
    const disk = new DiskCode(this.dir);
    this.main.reloadIfChanged();
    scanProject(this.main, this.drafts, disk, ownFolderTest(this.main, disk));
    return this;
  }

  /** A change of the repository, and a new scan of it. */
  change(files: Record<string, string | null>): this {
    put(this.dir, files);
    return this.scan();
  }

  get file(): InterviewFile {
    return readInterview(this.dir).file;
  }

  plan(): InterviewPlan {
    this.main.reloadIfChanged();
    const l = loadInterview(this.main, this.drafts);
    if (l.problem || !l.plan) throw new Error(l.problem ?? "no plan");
    return l.plan;
  }

  section(id: string): InterviewSection {
    const s = this.plan().sections.find((x) => x.id === id);
    if (!s) throw new Error(`No section ${id}`);
    return s;
  }

  find(id: string): FilledCard | undefined {
    for (const s of this.plan().sections) for (const c of s.cards) if (c.id === id) return filledCard(c, s.lists);
    return undefined;
  }

  card(id: string): FilledCard {
    const c = this.find(id);
    if (!c)
      throw new Error(
        `No card ${id}. There are: ${this.plan()
          .sections.flatMap((s) => s.cards.map((x) => x.id))
          .join(", ")}`,
      );
    return c;
  }

  ids(section: string): string[] {
    return this.section(section).cards.map((c) => c.id);
  }

  save(body: object, who = "Ann"): InterviewSaveResult {
    return saveInterview(this.main, this.drafts, body, { who, now: this.now(), mayLoosen: true });
  }

  /** Answers one card as the page sends it. */
  say(id: string, choice: string, values?: Record<string, InterviewValue>, more: Partial<InterviewAnswerInput> = {}, who = "Ann"): this {
    this.save({ answers: { [id]: { choice, of: this.card(id).of, ...(values ? { values } : {}), ...more } } }, who);
    return this;
  }

  answer(id: string): InterviewAnswer | undefined {
    return Object.hasOwn(this.file.answers, id) ? this.file.answers[id] : undefined;
  }

  /** "Approve all of these", for every open card of a section that dp backs. */
  approve(section: string, only: (id: string) => boolean = () => true): InterviewSaveResult {
    const open = this.section(section).cards.filter((c) => c.backed && c.state === "open" && only(c.id));
    return this.save({ approve: Object.fromEntries(open.map((c) => [c.id, c.of])) });
  }

  build(section: string, who = "Ann"): InterviewBuildResult {
    this.main.reloadIfChanged();
    return buildInterviewDraft(this.main, this.drafts, withoutOwnFolders(this.main, new DiskCode(this.dir)), { section, by: who, now: this.now() });
  }

  review(draftId: string): Record<string, ReviewItem> {
    return readReview(this.main.dir, draftId)!.items;
  }

  importFile(draftId: string): ImportFile {
    return readImportFile(this.main.dir, draftId)!;
  }

  /** Accepts what waits, and applies the draft. */
  apply(draftId: string): this {
    for (const [key, item] of Object.entries(this.review(draftId))) if (item.decision === "pending") setDecision(this.drafts, draftId, key, "accepted", "Tester");
    if (this.drafts.apply(draftId).kept) throw new Error("The draft was kept.");
    this.main.reloadIfChanged();
    return this;
  }

  /** Rejects an item in the review of a draft, as the page does it. Returns the cards that are asked again. */
  reject(draftId: string, key: string): string[] {
    const r = setDecision(this.drafts, draftId, key, "rejected", "Tester");
    const cards = [key, ...r.alsoRejected].flatMap((k) => r.review.items[k]?.cards ?? []);
    reopenCards(this.main, cards, "Tester", this.now());
    return cards;
  }

  /** Builds a section, applies the draft and scans again. */
  bring(section: string): InterviewBuildResult {
    const r = this.build(section);
    this.apply(r.draftId).scan();
    return r;
  }

  /** An edit of main by hand, as a person makes it on the diagram. */
  edit(fn: (ws: Workspace, sidecar: Sidecar) => void): this {
    this.main.reloadIfChanged();
    this.main.edit((ws, sidecar) => fn(ws, sidecar));
    return this;
  }

  /** The name, and what C1 and C2 need to know, answered once. */
  begin(o: { name?: string; who?: string[]; depth?: "c1" | "c2" | "c3" } = {}): this {
    this.say("about:name", "set", { name: o.name ?? "Shop" });
    this.say("about:users", o.who?.length ? "set" : "nobody", o.who?.length ? { who: { yes: o.who, no: [] } } : undefined);
    return this.say("about:depth", o.depth ?? "c3");
  }

  elements(): (Element & { parent: string | null; kind: string })[] {
    const ws = this.main.workspace;
    const out: (Element & { parent: string | null; kind: string })[] = [];
    for (const p of ws.model.people) out.push({ ...p, parent: null, kind: "person" });
    for (const s of ws.model.softwareSystems) {
      out.push({ ...s, parent: null, kind: "system" });
      for (const c of s.containers ?? []) {
        out.push({ ...c, parent: s.id, kind: "container" });
        for (const x of c.components ?? []) out.push({ ...x, parent: c.id, kind: "component" });
      }
    }
    return out;
  }

  element(name: string): Element & { parent: string | null; kind: string } {
    const found = this.elements().filter((e) => e.name === name);
    if (found.length !== 1) throw new Error(`${found.length} things are called ${name}: ${this.names().join(", ")}`);
    return found[0]!;
  }

  names(): string[] {
    return this.elements()
      .map((e) => e.name)
      .sort();
  }

  /** "a -> b: label", by name. */
  lines(): string[] {
    const names = new Map(this.elements().map((e) => [e.id, e.name]));
    const rels: Relationship[] = this.elements().flatMap((e) => e.relationships ?? []);
    return rels.map((r) => `${names.get(r.sourceId)} -> ${names.get(r.destinationId)}: ${r.description ?? ""}`).sort();
  }

  check(): CheckResult {
    this.main.reloadIfChanged();
    const code = new DiskCode(this.dir);
    const g = projectCodeGate(this.main, code);
    return checkProject(this.main, { keyCode: "problem" in g ? g : { source: g.source, gate: g.gate } });
  }
}

// ---------------------------------------------------------------- a person who answers at random

/** Numbers that look random and are the same each time (mulberry32). */
export function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Names people give: plain ones that come back on another card, other alphabets, marks, quotes, slashes and long ones. */
const NAMES = [
  "Billing",
  "Orders",
  "Partner bank",
  "Data warehouse",
  "Shop",
  "Ledger v2",
  "ledger v2",
  "Müller & Söhne",
  "Zahlungen/Rückgaben",
  'The "old" one',
  "it's here",
  "支払い",
  "Склад",
  "🚚 Delivery",
  "a > b",
  "#1",
  "---",
  "__proto__",
  "constructor",
  "card:c2:api",
  "el:shop",
  `Name ${"long ".repeat(30)}`,
];
const SAYS = ["Sends orders to", "Reads the price list of", "Überträgt Buchungen an", "Asks for a decision", "Writes the nightly export to", "送信する"];
const TOLD = ["Keeps every order until it is paid.", "Nobody knows it well: ask Marta, she wrote it.", "Vor 2019 geschrieben; läuft nachts.", "It turns a file into rows."];

export class Chance {
  constructor(private readonly next: () => number) {}
  one<T>(list: readonly T[]): T {
    if (!list.length) throw new Error("nothing to choose from");
    return list[Math.floor(this.next() * list.length)]!;
  }
  is(p: number): boolean {
    return this.next() < p;
  }
  some<T>(list: readonly T[], atLeast = 0): T[] {
    const out = list.filter(() => this.is(0.4));
    return out.length >= atLeast || !list.length ? out : [this.one(list)];
  }
}

/** What the repository has, for the fields that ask for a path. */
export interface Places {
  files: string[];
  folders: string[];
}
export function placesOf(repo: Repo): Places {
  const files = Object.keys(repo).filter((f) => !f.split("/").some((s) => s.startsWith(".")));
  const folders = new Set(files.flatMap((f) => f.split("/").slice(0, -1).map((_, n, all) => all.slice(0, n + 1).join("/")))); // prettier-ignore
  return { files, folders: [...folders].sort() };
}

const within = (paths: readonly string[], files: readonly string[]): string[] => files.filter((f) => paths.some((p) => p === "." || f === p || f.startsWith(`${p}/`)));

function textFor(key: string, max: number, c: Chance): string {
  const text =
    key === "name" ? c.one(NAMES) : key === "label" || key === "what" ? c.one(SAYS) : key === "technology" || key === "protocol" ? c.one(["Go", "Python, FastAPI", "HTTPS", "C#"]) : c.one(TOLD);
  return [...text].slice(0, Math.min(max, 200)).join("").trim();
}

/** One of a list. What people typed or ticked before is there with the parts dp found, and is picked as often. */
function pickFrom<T extends { id: string }>(list: readonly T[], c: Chance): T {
  const typed = list.filter((o) => o.id.includes("#"));
  return c.one(typed.length && c.is(0.5) ? typed : list);
}

/** A value a person could give to a field. undefined: they leave it as dp shows it. */
function valueFor(f: FilledField, c: Chance, at: Places): InterviewValue | undefined {
  switch (f.kind) {
    case "text":
      if (f.key === "globs") return c.one(["clients/**", "**/*.dump", "legacy/"]);
      if (f.key === "folders") return "old-copy/";
      if (f.value !== undefined && c.is(0.6)) return undefined;
      if (f.offers?.length && c.is(0.5)) return f.offers[0]!.text;
      return f.required || c.is(0.7) ? textFor(f.key, f.max, c) : undefined;
    case "pick": {
      if (f.typed !== undefined && (!f.options.length || c.is(0.3))) return `new:${textFor("name", f.max ?? 200, c)}`;
      if (!f.options.length) return undefined;
      return (f.required && f.value === undefined) || c.is(0.5) ? pickFrom(f.options, c).id : undefined;
    }
    case "ticks": {
      const yes = c.some(f.options, f.required && f.typed === undefined ? 1 : 0).map((o) => o.id);
      if (f.typed !== undefined && (!yes.length || c.is(0.3))) yes.push(`new:${textFor("name", f.max ?? 200, c)}`);
      return { yes, no: [] };
    }
    case "each":
      return Object.fromEntries(f.items.map((i) => [i.id, c.one(f.options).id]));
    case "rows": {
      const rows: Record<string, string>[] = [];
      for (let n = c.one([1, 1, 2, 3]); n > 0; n--) {
        const row: Record<string, string> = {};
        for (const k of f.columns) {
          if (k.options) {
            // No line from a thing to itself, and none between two outside systems: the page says so at once.
            const outside = k.options.find((o) => o.id === row.from)?.group;
            const left = k.key === "to" ? k.options.filter((o) => o.id !== row.from && (outside === undefined || o.group !== outside)) : k.options;
            if (left.length && (k.required || c.is(0.7))) row[k.key] = pickFrom(left, c).id;
          } else if (k.key === "path") {
            if (k.required || c.is(0.7)) row.path = c.one([...at.files, ...at.folders]);
          } else if (k.key === "paths")
            row.paths = c
              .some([...at.folders, ...at.files], 1)
              .slice(0, 4)
              .join(", ");
          else if (k.required || row.by || c.is(0.6)) row[k.key] = textFor(k.key, k.max, c);
        }
        if (f.columns.every((k) => !k.required || row[k.key])) rows.push(row);
      }
      return rows;
    }
    case "keyCode": {
      const files = within(f.paths, at.files);
      return files.length ? c.some(files, 1).slice(0, f.max).map((p) => ({ path: p })) : []; // prettier-ignore
    }
  }
}

/** Whether a field that has to be filled is empty: with no file to name, the page can only be answered another way. */
const empty = (f: FilledField, v: InterviewValue | undefined): boolean => f.required === true && (Array.isArray(v) ? !v.length : v === undefined && !("value" in f && f.value));

/** One answer a person could give to this card, or null when no choice of it can be filled in. */
export function randomAnswer(card: FilledCard, c: Chance, at: Places): InterviewAnswerInput | null {
  const left = [...card.choices.map((x) => x.key), "dont-know"];
  while (left.length) {
    const choice = c.one(left);
    left.splice(left.indexOf(choice), 1);
    if (choice === "dont-know") {
      // Rarely the first: an interview nobody can answer tests nothing.
      if (left.length && c.is(0.8)) continue;
      return { choice, of: card.of };
    }
    const values: Record<string, InterviewValue> = {};
    let filled = true;
    for (const f of [...card.fields, ...(card.choices.find((x) => x.key === choice)!.fields ?? [])]) {
      const v = valueFor(f, c, at);
      if (empty(f, v)) filled = false;
      if (v !== undefined) values[f.key] = v;
    }
    if (filled) return { choice, of: card.of, ...(Object.keys(values).length ? { values } : {}), ...(c.is(0.1) ? { note: c.one(TOLD) } : {}) };
  }
  return null;
}

// ---------------------------------------------------------------- the whole interview, answered at random

const isLeft = (c: InterviewCard): boolean => c.state === "open" || c.state === "changed";
/** No card is asked more often than this: each answer can open others, but none of them in a circle. */
const ASKED_MAX = 8;

/** The parts, stores and systems an answer picked that its field does not offer. */
function goneFrom(card: FilledCard): string[] {
  const fields = [...card.fields, ...(card.choices.find((x) => x.key === card.answer?.choice)?.fields ?? [])];
  return fields.flatMap((f): string[] => {
    const v = card.answer?.values?.[f.key];
    const known = (options: readonly { id: string }[], id: string | undefined): string[] => (id && /^(el|card):/.test(id) && !options.some((o) => o.id === id) ? [id] : []);
    if (f.kind === "pick") return known(f.options, v as string);
    if (f.kind === "ticks") return ((v as { yes: string[] } | undefined)?.yes ?? []).flatMap((id) => known(f.options, id));
    if (f.kind === "rows") return f.columns.flatMap((k) => (k.options ? ((v ?? []) as Record<string, string>[]).flatMap((row) => known(k.options!, row[k.key])) : []));
    return [];
  });
}

/**
 * What must hold of every plan. `moved`: what an answer put on main, and somebody moved out of the section since. `away`: the names
 * of the components that somebody moved, which are asked about where they are and where their code is.
 */
export function planProblems(p: InterviewPlan, moved: (ref: string, section: InterviewSection) => boolean = () => false, away: readonly string[] = []): string[] {
  const out: string[] = [];
  const all = p.sections.flatMap((s) => s.cards.map((c) => c.id));
  const twice = all.filter((id, n) => all.indexOf(id) !== n);
  if (twice.length) out.push(`cards with one ID: ${twice.join(", ")}`);
  for (const s of p.sections) {
    const ids = s.cards.map((c) => c.id);
    if (JSON.stringify(s.pages.flatMap((x) => x.cards).sort()) !== JSON.stringify([...ids].sort())) out.push(`${s.id}: the pages do not hold each card once`);
    const pages = s.pages.map((x) => x.cards.map((id) => s.cards.find((c) => c.id === id)!));
    const { counts } = s;
    if (s.cards.length && counts.left !== pages.filter((x) => x.some(isLeft)).length) out.push(`${s.id}: ${counts.left} left is not what the cards say`);
    if (counts.total !== pages.length || counts.answered + counts.unknown + counts.left !== counts.total) out.push(`${s.id}: the counts do not add up`);
    for (const c of s.cards) {
      if (c.after && !all.includes(c.after)) out.push(`${c.id} comes after ${c.after}, which is not there`);
      if (/\{\w+\}|undefined|\[object/.test(`${c.question} ${c.why} ${c.name ?? ""} ${c.choices.map((x) => x.label).join(" ")}`)) out.push(`${c.id} has a hole in its text: ${c.question}`);
      if (isLeft(c) && !c.choices.length) out.push(`${c.id} is open and has no answer to give`);
      // Which containers are worth opening is asked anew only when there is a new one. What is picked can have its own question open again: then it waits for that.
      const waits = (ref: string): boolean => ((x) => x !== undefined && x.state !== "answered" && x.state !== "inModel")(s.cards.find((x) => `card:${x.id}` === ref));
      const picked = c.state === "answered" && s.state === "open" && c.id !== cardIds.choose ? goneFrom(filledCard(c, s.lists)).filter((ref) => !waits(ref) && !moved(ref, s)) : [];
      if (picked.length) out.push(`${c.id} is answered with ${picked.join(", ")}, which the page does not offer`);
    }
    for (const [name, list] of Object.entries(s.lists)) {
      const twice = list.map((o) => o.id).filter((id, n, all) => all.indexOf(id) !== n);
      if (twice.length) out.push(`${s.id}: the list ${name} has ${twice.join(", ")} twice`);
    }
    // An outside system on main and a part of ours can have one name: then a line to each is asked about in the same words. So can a component and what it reads.
    const ends = (id: string): string => [p.proposals.get(id)?.line?.from, p.proposals.get(id)?.line?.to, /:reads#/.test(id) ? "read" : undefined].map((x) => x?.split(":")[0] ?? "").join();
    // Two parts with one name, given by a person, are one once the draft is made, also when one is on main. Until then each has its questions.
    const given = s.cards.flatMap((c) => (["rename", "own", "one"].includes(c.answer?.choice ?? "") && c.answer?.values?.name ? [`${c.answer.values.name as string}`] : []));
    const labels = [...(s.lists.components ?? []), ...(s.lists.containers ?? [])].map((o) => o.label);
    const twin = [...given.filter((x, n) => given.indexOf(x) !== n || labels.filter((l) => l === x).length > 1), ...(s.level === "c3" ? away : [])];
    const asked = s.cards.filter((c) => isLeft(c) && !twin.some((name) => c.question.includes(name))).map((c) => `${c.question} ${ends(c.id)}`);
    for (const q of new Set(asked.filter((x, n) => asked.indexOf(x) !== n))) out.push(`${s.id} asks twice: ${q}`);
  }
  return out;
}

/** Lines of main between our system and another one, each way, and lines into a container, that nobody is asked about one level deeper. */
function wayInProblems(w: Walk, p: InterviewPlan): string[] {
  const things = new Map(w.elements().map((e) => [e.id, e]));
  const lines = w.elements().flatMap((e) => e.relationships ?? []);
  const own = p.own.id;
  const out: string[] = [];
  for (const s of p.sections.filter((x) => x.state === "open")) {
    const card = (id: string): InterviewCard | undefined => s.cards.find((c) => c.id === id);
    if (s.id === "c2") {
      // While it is open which parts are one, nothing says whose the code is.
      if (s.cards.some((c) => c.id.startsWith("c2:shared:") && c.state !== "answered") || !(s.lists.containers ?? []).length) continue;
      const rows = (card("c2:ask:calls")?.answer?.values?.rows ?? []) as Record<string, string>[];
      const ofUs = (id: string): boolean => ((e) => e !== undefined && (e.parent === own || things.get(e.parent ?? "")?.parent === own))(things.get(id));
      for (const r of lines) {
        const back = r.destinationId === own;
        const other = things.get(back ? r.sourceId : r.destinationId)!;
        if (other.kind !== "system" || (!back && r.sourceId !== own)) continue;
        const cards = s.cards.filter((c) => c.id.startsWith("c2:line:") && p.proposals.get(c.id)?.line?.to === `el:${other.id}`);
        if (back ? cards.some((c) => c.answer?.choice === "turn") : cards.length) continue;
        if (rows.some((x) => x[back ? "from" : "to"] === `el:${other.id}`)) continue;
        if (lines.some((x) => (back ? x.sourceId === other.id && ofUs(x.destinationId) : x.destinationId === other.id && ofUs(x.sourceId)))) continue;
        const touch = card(`c2:touch:${other.id}`);
        // "None of them directly" was said of the system, whatever way was asked about then.
        const asks = touch && (["none", "dont-know"].includes(touch.answer?.choice ?? "") || (p.proposals.get(touch.id)?.line?.from === `el:${other.id}`) === back);
        const with2 = back && touch && (Object.hasOwn(touch.answer?.values ?? {}, "back") || touch.choices.some((c) => c.fields?.some((f) => f.key === "back")));
        if (!asks && !with2) out.push(`nobody asks which part ${back ? `${other.name} calls` : `talks to ${other.name}`}`);
      }
    }
    const inside = s.container?.id;
    if (inside === undefined) continue;
    const at = (id: string): string => ((e) => (e?.kind === "component" ? e.parent! : id))(things.get(id));
    const isIn = (id: string): boolean => id !== inside && at(id) === inside;
    const callers = lines.filter((r) => r.destinationId === inside && at(r.sourceId) === r.sourceId && r.sourceId !== own);
    const missed = callers.filter((r) => !lines.some((x) => isIn(x.destinationId) && at(x.sourceId) === r.sourceId));
    const parts = s.cards.some((c) => c.id.startsWith("c3:line:")) || lines.some((r) => isIn(r.sourceId)) || w.elements().some((e) => e.parent === inside);
    const asks = card(cardIds.standing("c3", "entry", inside));
    if (missed.length && parts && !asks) out.push(`${s.id}: nobody asks which part ${things.get(missed[0]!.sourceId)!.name} calls`);
    if (asks && isLeft(asks) && asks.state === "open" && !missed.length) out.push(`${s.id}: who calls it is asked, and every caller has its part`);
  }
  return out;
}

/** Answers a build leaves out for something nobody is asked about any more: they would wait for ever. */
function waitsForNothing(p: InterviewPlan, held: readonly { card: string; why: string }[]): string[] {
  const cards = new Map(p.sections.flatMap((s) => s.cards.map((c) => [c.id, filledCard(c, s.lists)] as const)));
  const asks = [...cards.values()].some((c) => /^c(2:shared|3:layers):/.test(c.id) && c.state !== "answered" && c.state !== "inModel");
  // A row or a card that is held says why itself: what is said about it waits with it.
  const heldToo = new Set(held.map((h) => h.card));
  return held.flatMap(({ card, why }) => {
    const about = familyOf(card)?.parts.object ?? "";
    if (!why.endsWith(TEXTS.held.replace("{name}", "")) || heldToo.has(rowCard(about) ?? about)) return [];
    const { from = "", to = "" } = p.proposals.get(card)?.line ?? {};
    const refs = [from, to, `card:${familyOf(card)?.parts.object ?? ""}`, ...(JSON.stringify(cards.get(card)?.answer?.values ?? {}).match(/card:[^"]+/g) ?? [])]
      .filter((r) => r.startsWith("card:"))
      .map((r) => r.slice(5));
    const open = refs.some((r) => ((c) => (c ? c.state !== "answered" && c.state !== "inModel" : asks))(cards.get(r) ?? cards.get(r.split("#")[0]!)) || heldToo.has(rowCard(r) ?? ""));
    return open ? [] : [`${card} waits for nothing: ${why}`];
  });
}

type Fixed = "name" | "description" | "technology" | "owner" | "keyCode" | "parent";
/** A field of main as text. */
function textOf(x: Element | Relationship, k: Fixed): string {
  if (k === "owner") return x.properties?.["dp.owner"] ?? "";
  if (k === "keyCode") return storedKeyCode(x as Element).map((e) => `${e.path}#${e.name ?? ""}`).join(", "); // prettier-ignore
  return ((x as unknown as Record<string, unknown>)[k] as string | null | undefined) ?? "";
}

/** What a person did to main by hand, and what must hold of it from then on. */
class Hand {
  /** By ID: what they set, and what they deleted since when. An empty text: they took it off. */
  readonly #said = new Map<string, Partial<Record<Fixed, string>>>();
  readonly #off = new Map<string, { at: string; waiting: ReadonlySet<string> }>();
  readonly #copies = new Set<string>();
  /** By section: the answers its last draft left out. They wait for theirs. */
  readonly held = new Map<string, readonly string[]>();
  readonly #gone = new Map<string, { at: string; kind: string; by: string[] }>();
  #n = 0;

  constructor(
    private readonly w: Walk,
    private readonly c: Chance,
  ) {}

  #lines(): Relationship[] {
    return this.w.elements().flatMap((e) => e.relationships ?? []);
  }

  #set(id: string, patch: Partial<Record<Fixed, string>>): void {
    this.#said.set(id, { ...this.#said.get(id), ...patch });
    const { drafts } = this.w.file;
    const waiting = this.w.plan().sections.flatMap((s) => s.cards.flatMap((c) => (c.answer && c.answer.at > (drafts[s.id]?.at ?? "") ? [c.id] : [])));
    const then = { at: this.w.now(), waiting: new Set([...waiting, ...[...this.held.values()].flat()]) };
    for (const k of Object.keys(patch)) this.#off.set(`${id} ${k}`, then);
  }

  /**
   * Whether an answer about this thing, or about the ends of this line, was given since then, or had no draft yet by then: that one
   * writes it. Each is named by its ID, its name, its folder or the question that made it.
   */
  #answeredSince(ids: readonly string[], then: { at: string; waiting: ReadonlySet<string> }, p: InterviewPlan): boolean {
    const { made, answers } = this.w.file;
    const called = this.w.elements().flatMap((e) => (ids.includes(e.id) ? [e.name, ...storedCodePaths(e)] : []));
    const names = [...ids, ...called, ...Object.entries(made).flatMap(([key, x]) => (ids.includes(x) ? [key] : []))].map((x) => JSON.stringify(x).slice(1, -1));
    return p.sections.some((s) =>
      s.cards.some((c) => {
        const a = Object.hasOwn(answers, c.id) ? answers[c.id] : undefined;
        if (!a || !(a.at > then.at || then.waiting.has(c.id))) return false;
        const text = JSON.stringify([c.id, c.question, p.proposals.get(c.id), a.values, s.container]);
        return names.some((n) => text.includes(n));
      }),
    );
  }

  #forget(id: string, kind: string): void {
    this.#said.delete(id);
    this.#copies.delete(id);
    const by = Object.entries(this.w.file.made).flatMap(([key, x]) => (x === id ? [key] : []));
    this.#gone.set(id, { at: this.w.now(), kind, by });
  }

  /** The names of the components they moved. */
  away(): string[] {
    return this.w.elements().flatMap((e) => (this.#said.get(e.id)?.parent ? [e.name] : []));
  }

  /** One change as people make it: other words or none, another place, a link to the shared catalog, or away with it. */
  change(files: readonly string[]): string {
    const { w, c } = this;
    const kind = c.one(["delete", "rename", "describe", "move", "line", "label", "protocol", "technology", "owner", "key code", "key code", "link", "link"]);
    const text = `By hand ${++this.#n}`;
    const lines = this.#lines();
    if (kind === "line" || kind === "label" || kind === "protocol") {
      // What a line speaks is mostly taken off where it is written.
      const those = kind === "protocol" && c.is(0.8) ? lines.filter((r) => r.technology) : lines;
      if (!those.length) return "nothing";
      const { id } = c.one(those);
      if (kind === "protocol") {
        const technology = c.is(0.7) ? "" : text;
        w.edit((ws) => updateRelationship(ws, id, { technology: technology ? [technology] : [] }));
        this.#set(id, { technology });
      } else if (kind === "label") {
        w.edit((ws) => updateRelationship(ws, id, { description: text }));
        this.#set(id, { description: text });
      } else {
        w.edit((ws) => deleteRelationship(ws, id));
        this.#forget(id, "line");
      }
      return `${kind} ${id}`;
    }
    const things = w.elements().filter((e) => e.id !== w.file.made["about:name"]);
    if (!things.length) return "nothing";
    // The questions of C3 are about a container as a whole: there the two meet most.
    const containers = things.filter((e) => e.kind === "container" && e.properties?.["dp.code.paths"]);
    const e = c.one(containers.length && (kind === "link" || kind === "key code") && c.is(0.7) ? containers : things);
    if (kind === "delete") {
      const all = new Map([...w.elements().map((x): [string, string] => [x.id, x.kind]), ...lines.map((r): [string, string] => [r.id, "line"])]);
      w.edit((ws) => deleteElement(ws, e.id));
      for (const x of [...w.elements(), ...this.#lines()]) all.delete(x.id);
      for (const [id, was] of all) this.#forget(id, was);
    } else if (kind === "move") {
      const homes = w.elements().filter((x) => x.kind === "container" && x.id !== e.parent);
      if (e.kind !== "component" || !homes.length) return "nothing";
      const parent = c.one(homes).id;
      try {
        w.edit((ws) => moveElement(ws, e.id, parent));
      } catch {
        return "nothing"; // one there has the name
      }
      this.#set(e.id, { parent });
    } else if (kind === "key code") {
      // Up to the limit, or none: what an answer adds has no room, or is new.
      const some = e.kind === "container" && c.is(0.7) ? Array.from({ length: KEY_CODE_MAX - c.one([0, 0, 1, 2, 3]) }, (_, k) => ({ path: c.one(files), name: `n${k}` })) : [];
      const paths = e.properties?.["dp.code.path"];
      try {
        w.edit((ws, sc) => updateElement(ws, sc, e.id, { keyCode: some }));
      } catch {
        return `nothing: ${paths}`; // a file outside its folders
      }
      this.#set(e.id, {
        keyCode: textOf(
          w.elements().find((x) => x.id === e.id)!,
          "keyCode",
        ),
      });
    } else if (kind === "link") {
      if (e.properties?.["dp.catalog"]) return "nothing";
      const built = e.kind === "container" || e.kind === "component";
      const technology = built && c.is(0.5) ? text : null;
      const description = c.is(0.5) ? text : "";
      w.edit((ws) => linkCatalog(ws, e.id, { id: `cat-${this.#n}`, kind: e.kind === "system" ? "softwareSystem" : (e.kind as "person"), name: e.name, description, technology, parentId: null }));
      this.#set(e.id, { name: e.name, description, ...(built ? { technology: technology ?? "" } : {}) });
      this.#copies.add(e.id);
    } else {
      // Whose a linked copy is, is the project's own; its name and its words are the catalog's.
      if (kind !== "owner" && e.properties?.["dp.catalog"]) return "nothing";
      if (kind === "technology" && e.kind !== "container" && e.kind !== "component") return "nothing";
      const value = kind !== "rename" && c.is(0.5) ? "" : text;
      const k = kind === "rename" ? "name" : kind === "describe" ? "description" : (kind as "owner" | "technology");
      w.edit((ws, sc) => updateElement(ws, sc, e.id, { [k]: k === "technology" ? (value ? [value] : []) : value }));
      this.#set(e.id, { [k]: value });
    }
    return `${kind} ${e.id} ${JSON.stringify(this.#said.get(e.id))}`;
  }

  /** What a build wrote over, or brought back though nobody answered for it again. `plan`: the one it was built from. */
  problems(plan: InterviewPlan): string[] {
    const { made, answers } = this.w.file;
    const now = new Map([...this.w.elements(), ...this.#lines()].map((x) => [x.id, x as (Element | Relationship) & { kind?: string }]));
    const over = [...this.#said].flatMap(([id, said]) =>
      (Object.entries(said) as [Fixed, string][]).flatMap(([k, v]) => {
        const x = now.get(id);
        if (!x || textOf(x, k) === v) return [];
        // An answer given since fills what is empty, adds to a list, and says who owns it now: never what a linked copy has from the catalog.
        const copy = this.#copies.has(id) && k !== "owner" && k !== "keyCode";
        const ends: string[] = "sourceId" in x ? [x.sourceId as string, x.destinationId as string] : [id];
        const grew = (k === "technology" || k === "keyCode") && textOf(x, k).startsWith(v);
        if (!copy && (v === "" || k === "owner" || grew) && this.#answeredSince(ends, this.#off.get(`${id} ${k}`)!, plan)) {
          delete said[k]; // it is that answer's now, whatever becomes of the answer
          return [];
        }
        return [`${k} of ${id} was written over: ${JSON.stringify(v)} is ${JSON.stringify(textOf(x, k))}`];
      }),
    );
    // A line has no entry in `made`: the walk only looks at the things. One of another kind is another thing, which had to wait for the name.
    const again = (id: string, at: string): boolean =>
      Object.entries(made).some(([key, x]) => x === id && Object.entries(answers).some(([card, a]) => a.at > at && (key === card || key.startsWith(`${card}#`))));
    // What another answer makes under an ID that is free again is another thing.
    const same = (id: string, by: readonly string[]): boolean => !by.length || !Object.entries(made).some(([key, x]) => x === id && !by.includes(key));
    const back = [...this.#gone].flatMap(([id, { at, kind, by }]) => (kind !== "line" && now.get(id)?.kind === kind && same(id, by) && !again(id, at) ? [`${id} came back`] : []));
    return [...over, ...back];
  }
}

/**
 * Files to open first that a person picked, and that are neither on main after the draft nor accounted for: held or left out with a
 * reason, or asked again.
 */
function lostPicks(w: Walk, was: InterviewSection, r: InterviewBuildResult): string[] {
  const told = new Set([...r.held, ...(r.warnings as { card?: string }[])].map((x) => x.card));
  const now = new Map(w.plan().sections.flatMap((s) => s.cards.map((c) => [c.id, c])));
  const pin = (k: { path: string; name?: string }): string => `${k.path}#${k.name ?? ""}`;
  const kept = new Set(w.elements().flatMap((e) => storedKeyCode(e).map(pin)));
  // Somebody deleted the part: the question that made it says so, and its files come back with it.
  const ids = new Set(w.elements().map((e) => e.id));
  const gone = (card: string): boolean => ((of) => of !== undefined && !ids.has(of))(w.file.made[familyOf(card)?.parts.object ?? ""]);
  return was.cards.flatMap((c) => {
    const code = c.state === "answered" ? c.answer?.values?.code : undefined;
    if (!Array.isArray(code) || told.has(c.id) || gone(c.id) || now.get(c.id)?.state !== "answered") return [];
    return (code as { path: string; name?: string }[]).filter((k) => !kept.has(pin(k))).map((k) => `${k.path} of ${c.id} is nowhere, and nothing says so`);
  });
}

/** What an applied draft can change: the model with its settings, and the questions it adds to the checklist. */
const mainFiles = (w: Walk): string =>
  JSON.stringify(Object.entries(modelFiles(w.dir)).filter(([file]) => /^(workspace\.json|designperspectives\.json|checklist\/)/.test(file))); // prettier-ignore

/** The state and the mark of every card: what a scan of the same code must leave as it is. */
export const marksOf = (p: InterviewPlan): string => JSON.stringify(p.sections.map((s) => [s.id, s.state, s.ready, s.cards.map((c) => [c.id, c.state, c.of])]));

/** A change of the code between two drafts, in `repo` and on disk, with a new scan. Returns what it was. */
function changeCode(w: Walk, repo: Repo, c: Chance, n: number): string {
  const { files, folders } = placesOf(repo);
  const kind = c.one(["line", "folder", "gone", "moved"]);
  const write = (change: Record<string, string | null>): void => {
    for (const [f, text] of Object.entries(change)) {
      if (text === null) delete repo[f];
      else repo[f] = text;
    }
    w.change(change);
  };
  if (kind === "line" || !folders.length) {
    const f = c.one(files);
    write({ [f]: `\n${repo[f]}` });
    return `line ${f}`;
  }
  if (kind === "folder") {
    write({ [`extra${n}/a.py`]: "A = 1\n", [`extra${n}/b.py`]: "B = 1\n" });
    return `folder extra${n}`;
  }
  const folder = c.one(folders);
  const below = files.filter((f) => f.startsWith(`${folder}/`));
  const moved = kind === "moved" ? below.map((f) => [`${folder}-new${f.slice(folder.length)}`, repo[f]!] as const) : [];
  write({ ...Object.fromEntries(below.map((f) => [f, null])), ...Object.fromEntries(moved) });
  return `${kind} ${folder}`;
}

/**
 * Answers what is open, builds what is ready, applies it and scans again, until nothing is left. `life`: how often something else
 * happens in between, at most: main or the code is changed, a draft is thrown away, an item of it is rejected. Returns what went
 * wrong; no problem is a walk that ended as it should.
 */
export function wander(w: Walk, code: Repo, seed: number, o: { life?: number; log?: (line: string) => void } = {}): { problems: string[]; builds: number; answers: number } {
  const c = new Chance(randomFrom(seed));
  const repo = { ...code };
  let left = o.life ?? 0;
  const happens = (p: number): boolean => left > 0 && c.is(p) && left-- > 0;
  const log = o.log ?? (() => {});
  const problems: string[] = [];
  const asked = new Map<string, number>();
  const hand = new Hand(w, c);
  let [builds, answers] = [0, 0];
  const end = () => ({ problems: [...new Set(problems)], builds, answers });
  for (;;) {
    const p = w.plan();
    const inside = new Map(w.elements().flatMap((e) => (e.kind === "component" ? [[e.id, e.parent] as const] : [])));
    problems.push(...planProblems(p, (ref, s) => ((at) => at !== undefined && at !== s.container?.id)(inside.get(w.file.made[ref.slice(5)] ?? "")), hand.away()));
    problems.push(...wayInProblems(w, p));
    // Only a row they took out of an answer again can be gone while the code and main are left alone, and the question what the code as
    // a whole is, once a draft of theirs made a part of it.
    const lost = o.life ? [] : p.dropped.filter((d) => rowCard(familyOf(d.id)?.parts.object ?? "") === null && !(d.id === cardIds.root && w.elements().some((e) => e.kind === "container")));
    problems.push(...lost.map((d) => `${d.id} is listed without a question, and nothing was taken away`));
    const open = p.sections.filter((s) => s.state === "open");
    const todo = open.flatMap((s) => s.cards.filter(isLeft).map((x) => x.id));
    const at = placesOf(repo);
    for (const id of todo) {
      const card = w.find(id);
      if (!card || !isLeft(card)) continue; // an answer before it took it away
      asked.set(id, (asked.get(id) ?? 0) + 1);
      if (asked.get(id)! > ASKED_MAX) return problems.push(`${id} is asked again and again: ${card.note}`), end(); // prettier-ignore
      // Without the name nothing can be built, and the page says so.
      const known: Record<string, InterviewAnswerInput> = {
        "about:name": { choice: "set", of: card.of, values: { name: "Shop" } },
        "about:own-system": { choice: "new", of: card.of },
        // Most of what can go wrong is inside the containers.
        ...(c.is(0.8) ? { "about:depth": { choice: "c3", of: card.of } } : {}),
      };
      const a = known[id] ?? randomAnswer(card, c, at);
      if (!a) return problems.push(`${id} has no answer that can be filled in`), end(); // prettier-ignore
      log(`${id} ${JSON.stringify(a)}`);
      try {
        w.save({ answers: { [id]: a } });
        answers++;
      } catch (e) {
        // A file in a folder they left out before: the refusal says which, and the card is still there to answer.
        if (/ is not opened: it is excluded/.test((e as Error).message)) continue;
        return problems.push(`${id} takes no ${JSON.stringify(a)}: ${(e as Error).message}`), end(); // prettier-ignore
      }
    }
    if (todo.length) continue;
    const section = open.find((s) => s.ready > 0 && !s.blocked && !(asked.get(`held ${s.id}`) ?? 0));
    if (!section) {
      const blocked = open.find((s) => s.blocked);
      // The page says that the scan is old, with the button for a new one: a folder they added back after the last scan, and no draft since.
      if (blocked && w.plan().rescan) {
        const now = w.scan().plan();
        log(`SCANNED for ${blocked.id}`);
        if (now.rescan === null) continue;
        problems.push(`a new scan is asked for right after one: ${now.rescan}`);
      }
      if (blocked) problems.push(`${blocked.id} stays blocked: ${blocked.blocked}`);
      break;
    }
    const was = w.plan();
    const main = mainFiles(w);
    const before = { ...w.file.made };
    const kindOf = (id: string) => w.elements().find((e) => e.id === id)?.kind;
    const kinds = new Map(w.elements().map((e) => [e.id, e.kind]));
    try {
      const r = w.build(section.id);
      builds++;
      problems.push(...waitsForNothing(was, r.held));
      hand.held.set(
        section.id,
        r.held.map((h) => h.card),
      );
      log(`BUILT ${section.id}: ${JSON.stringify(r.report)} held ${JSON.stringify(r.held)}`);
      if (happens(0.1)) {
        w.drafts.remove(r.draftId);
        log("THROWN AWAY");
        continue;
      }
      const rejects = happens(0.15);
      if (rejects) log(`REJECTED ${w.reject(r.draftId, c.one(Object.keys(w.review(r.draftId)))).join(", ")}`);
      w.apply(r.draftId).scan();
      // The page offered this draft: a person who applies it finds something in it.
      if (!rejects) problems.push(...lostPicks(w, section, r));
      if (!rejects && mainFiles(w) === main) problems.push(`the draft of ${section.id} changes nothing, and ${section.ready} answers waited for it`);
    } catch (e) {
      const body = e instanceof InterviewBuildRefused ? e.body : { errors: [{ message: String((e as Error).stack) }] };
      if (!(e instanceof InterviewBuildRefused && e.message === TEXTS.onlyHeld)) {
        // A path a person typed can be gone from the code by now. The refusal names the question, so they go there and answer it anew.
        const errors = (body.errors ?? []) as { message: string; card?: string }[];
        const cards = errors.flatMap((x) => (/does not exist in the code folder/.test(x.message) && x.card ? [x.card] : []));
        if (!cards.length || cards.length < errors.length) return problems.push(`${section.id} cannot be built: ${(e as Error).message} ${JSON.stringify(body)}`), end(); // prettier-ignore
        w.save({ answers: Object.fromEntries(cards.map((id) => [id, null])) });
        continue;
      }
      const held = (body.held ?? []) as { card: string; why: string }[];
      problems.push(...waitsForNothing(was, held));
      if (new Set(held.filter((h) => h.why).map((h) => h.card)).size < section.ready)
        problems.push(`${section.id} says that ${section.ready} answers wait, and why only of ${held.map((h) => h.card).join(", ")}`);
      asked.set(`held ${section.id}`, 1);
      continue;
    }
    asked.delete(`held ${section.id}`);
    // The same row can be answered as another kind of thing later: then it is another thing.
    for (const [key, id] of Object.entries(before)) {
      const now = w.file.made[key]!;
      if (kinds.has(id) && now !== id && kindOf(now) === kinds.get(id)) problems.push(`${key} was ${id} and is made again as ${now}`);
    }
    const lines = w.elements().flatMap((e) => (e.relationships ?? []).map((r) => `${r.sourceId} -> ${r.destinationId}: ${r.description ?? ""}`));
    for (const l of new Set(lines.filter((x, n) => lines.indexOf(x) !== n))) problems.push(`two lines ${l}`);
    problems.push(...hand.problems(was));
    // Who opens the diagram changes more than one thing.
    if (happens(0.6)) for (let n = c.one([1, 2, 4, 6]); n > 0; n--) log(`BY HAND ${hand.change(placesOf(repo).files)}`);
    if (happens(0.4)) {
      const marks = marksOf(w.scan().plan());
      const what = changeCode(w, repo, c, builds);
      log(`CODE ${what}`);
      if (what.startsWith("line ") && marksOf(w.plan()) !== marks) problems.push(`${what} was only moved down, and the questions changed`);
    }
  }
  problems.push(...w.check().errors.map((e) => `dp check: ${e}`));
  return end();
}

// ---------------------------------------------------------------- repositories of very different kinds

const npm = (name: string, more: object = {}): string => `${JSON.stringify({ name, ...more }, null, 2)}\n`;

export const REPOS: Readonly<Record<string, Repo>> = {
  "one script": { "report.py": "import csv\n\ndef main():\n    print(sum(1 for _ in csv.reader(open('orders.csv'))))\n\nmain()\n" },

  "a library": {
    "package.json": npm("money-math", { description: "Adds amounts of money without rounding twice.", main: "src/index.ts", dependencies: { "decimal.js": "10" }, devDependencies: { vitest: "2" } }),
    "README.md": "# money-math\n\nAdds amounts of money without rounding twice.\n",
    "src/index.ts": 'export * from "./rounding/half-even";\nexport * from "./currency/table";\n',
    "src/rounding/half-even.ts": "export const halfEven = (n: number) => Math.round(n);\n",
    "src/rounding/up.ts": "export const up = (n: number) => Math.ceil(n);\n",
    "src/currency/table.ts": 'import { halfEven } from "../rounding/half-even";\nexport const digits = (c: string) => halfEven(c.length);\n',
    "src/currency/names.ts": "export const names = [];\n",
    "tests/rounding.test.ts": 'import { halfEven } from "../src/rounding/half-even";\n',
  },

  "a monorepo": {
    "package.json": npm("shop-root", { private: true, workspaces: ["packages/*", "apps/*"] }),
    "apps/web/package.json": npm("@shop/web", { description: "The shop people open.", scripts: { start: "vite preview" }, dependencies: { "@shop/ui": "*", "@sentry/react": "8", "left-pad": "1" } }),
    "apps/web/src/pages/home.tsx": 'import { Button } from "../../../../packages/ui/src/button";\nexport const Home = () => Button;\n',
    "apps/web/src/pages/cart.tsx": 'import { total } from "../cart/total";\nexport const Cart = () => total;\n',
    "apps/web/src/cart/total.ts": "export const total = 1;\n",
    "apps/web/src/cart/lines.ts": "export const lines = 1;\n",
    "apps/api/package.json": npm("@shop/api", { scripts: { start: "node dist/main.js" }, dependencies: { stripe: "14", pg: "8", "@acme/fraud-client": "2" } }),
    "apps/api/src/orders/place.ts": 'import { charge } from "../payments/charge";\nexport const place = () => charge();\n',
    "apps/api/src/orders/list.ts": "export const list = () => [];\n",
    "apps/api/src/payments/charge.ts": 'import Stripe from "stripe";\nexport const charge = () => new Stripe("");\n',
    "apps/api/src/payments/refund.ts": "export const refund = () => 1;\n",
    "packages/ui/package.json": npm("@shop/ui", { description: "Buttons and forms." }),
    "packages/ui/src/button.tsx": "export const Button = 1;\n",
    "packages/config/package.json": npm("@shop/config"),
    "packages/config/index.js": "module.exports = {};\n",
    CODEOWNERS: "* @shop/platform\n/apps/api/ @shop/payments\n",
  },

  "only infrastructure files": {
    "main.tf": 'resource "aws_db_instance" "orders" {\n  engine = "postgres"\n}\nresource "aws_s3_bucket" "exports" {}\n',
    "k8s/api.yaml":
      "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\nspec:\n  template:\n    spec:\n      containers:\n        - name: api\n          image: registry.example.com/shop/api:1\n",
    "k8s/nightly.yaml": "apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: nightly-report\nspec:\n  schedule: '0 2 * * *'\n",
    Dockerfile: "FROM nginx:1.27\n",
  },

  "no manifest at all": {
    "parser/lexer.c": '#include "../common/str.h"\nint lex(void) { return 0; }\n',
    "parser/parse.c": '#include "../common/str.h"\nint parse(void) { return 0; }\n',
    "common/str.h": "int len(const char *s);\n",
    "common/str.c": '#include "str.h"\nint len(const char *s) { return 0; }\n',
    "main.c": '#include "parser/parse.h"\nint main(void) { return 0; }\n',
    "notes/todo.txt": "write it\n",
  },

  "Java with Maven": {
    "pom.xml":
      "<project>\n  <groupId>com.example</groupId>\n  <artifactId>claims</artifactId>\n  <packaging>pom</packaging>\n  <modules><module>server</module><module>batch</module></modules>\n</project>\n",
    "server/pom.xml":
      "<project>\n  <artifactId>claims-server</artifactId>\n  <description>Takes and checks claims.</description>\n  <dependencies>\n    <dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId></dependency>\n    <dependency><groupId>com.acme</groupId><artifactId>acme-rating-client</artifactId></dependency>\n  </dependencies>\n</project>\n",
    "server/Dockerfile": "FROM eclipse-temurin:21\n",
    "server/src/main/java/com/example/claims/controller/ClaimController.java":
      "package com.example.claims.controller;\nimport com.example.claims.service.ClaimService;\nclass ClaimController { ClaimService s; }\n",
    "server/src/main/java/com/example/claims/controller/HealthController.java": "package com.example.claims.controller;\nclass HealthController {}\n",
    "server/src/main/java/com/example/claims/service/ClaimService.java":
      "package com.example.claims.service;\nimport com.example.claims.repository.ClaimRepository;\npublic class ClaimService { ClaimRepository r; }\n",
    "server/src/main/java/com/example/claims/service/RatingService.java": "package com.example.claims.service;\npublic class RatingService {}\n",
    "server/src/main/java/com/example/claims/repository/ClaimRepository.java": "package com.example.claims.repository;\npublic class ClaimRepository {}\n",
    "server/src/main/java/com/example/claims/repository/Rows.java": "package com.example.claims.repository;\nclass Rows {}\n",
    "server/src/main/resources/application.properties": "rating.url=https://rating.acme.example/v2\n",
    "batch/pom.xml": "<project>\n  <artifactId>claims-batch</artifactId>\n</project>\n",
    "batch/src/main/java/com/example/batch/Nightly.java": "package com.example.batch;\nclass Nightly { public static void main(String[] a) {} }\n",
  },

  Go: {
    "go.mod": "module example.com/tracker\n\ngo 1.23\n\nrequire (\n\tgithub.com/redis/go-redis/v9 v9.5.1\n\tgithub.com/acme/geo-sdk v1.0.0\n\tgolang.org/x/text v0.14.0 // indirect\n)\n",
    "cmd/server/main.go": 'package main\n\nimport "example.com/tracker/internal/routes"\n\nfunc main() { routes.Serve() }\n',
    "cmd/worker/main.go": 'package main\n\nimport "example.com/tracker/internal/store"\n\nfunc main() { store.Open() }\n',
    "internal/routes/routes.go": 'package routes\n\nimport "example.com/tracker/internal/store"\n\nfunc Serve() { store.Open() }\n',
    "internal/routes/health.go": "package routes\n",
    "internal/store/store.go": "package store\n\nfunc Open() {}\n",
    "internal/store/rows.go": "package store\n",
    Dockerfile: "FROM golang:1.23\n",
  },

  "services from one build": {
    "compose.yml":
      'services:\n  api:\n    build: ./app\n    ports: ["8000:8000"]\n    depends_on: [db, cache]\n    environment:\n      MAIL_URL: smtp://mail:1025\n      LEDGER_URL: ${LEDGER_URL}\n  worker:\n    build: ./app\n    command: run-worker\n    depends_on: [cache]\n  scheduler:\n    build: ./app\n    depends_on: [cache]\n  site:\n    build: ./site\n    depends_on: [api]\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7\n  mail:\n    image: mailhog/mailhog\n',
    ".env.example": "LEDGER_URL=\nAPP_NAME=shop\n",
    "app/Dockerfile": "FROM python:3.12\n",
    "app/requirements.txt": "fastapi\nredis\nstripe\nacme-tax-client\n",
    "app/README.md": "# App\n\nTakes orders and sends them on.\n",
    "app/orders/api.py": "from billing.invoice import make\n\ndef place():\n    return make()\n",
    "app/orders/rules.py": "LIMIT = 3\n",
    "app/billing/invoice.py": "import stripe\n\ndef make():\n    return stripe\n",
    "app/billing/tax.py": "RATE = 1\n",
    "app/main.py": '@app.post("/webhooks/stripe")\ndef hook():\n    return 1\n',
    "site/package.json": npm("site", { scripts: { start: "node server.js" } }),
    "site/server.js": 'fetch("https://maps.weather.example/today");\n',
    "loose/one.py": "A = 1\n",
    "docs/how.md": "# How\n",
    CODEOWNERS: "/app/billing/ @shop/money\n/site/ @shop/web\n",
  },

  "a .NET solution": {
    "Desk.sln": "Microsoft Visual Studio Solution File\n",
    "Desk.Web/Desk.Web.csproj":
      '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <ItemGroup>\n    <PackageReference Include="Azure.Storage.Blobs" Version="12.0.0" />\n    <PackageReference Include="Acme.Sms.Client" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n',
    "Desk.Web/Program.cs": "using Desk.Core;\nclass Program {}\n",
    "Desk.Web/Pages/Index.cs": "namespace Desk.Web.Pages;\nclass Index {}\n",
    "Desk.Web/Pages/Ticket.cs": "namespace Desk.Web.Pages;\nclass Ticket {}\n",
    "Desk.Core/Desk.Core.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    "Desk.Core/Tickets.cs": "namespace Desk.Core;\npublic class Tickets {}\n",
  },

  "functions and a page": {
    "serverless.yml": "service: resize\nprovider:\n  name: aws\nfunctions:\n  resize:\n    handler: src/resize.handler\n  clean:\n    handler: src/clean.handler\n",
    "package.json": npm("resize", { dependencies: { "@aws-sdk/client-s3": "3", sharp: "0.33" } }),
    "src/resize.js": 'const s3 = require("@aws-sdk/client-s3");\nexports.handler = () => s3;\n',
    "src/clean.js": "exports.handler = () => 1;\n",
    "web/index.html": "<h1>Pictures</h1>\n",
    "web/app.js": 'fetch("/upload");\n',
  },

  "only ready-made images": {
    "docker-compose.yml": "services:\n  blog:\n    image: ghost:5\n    depends_on: [db]\n  db:\n    image: mysql:8\n  adminer:\n    image: adminer\n",
  },

  "only a text": { "README.md": "# Plans\n\nThere is no code here yet.\n" },

  "folders and files with odd names": {
    "Büro & Co/package.json": npm("büro", { scripts: { start: "node ." }, dependencies: { stripe: "1" } }),
    "Büro & Co/Rechnung's/a.js": 'require("../Post (alt)/b");\n',
    "Büro & Co/Rechnung's/c.js": "1;\n",
    "Büro & Co/Post (alt)/b.js": "1;\n",
    "Büro & Co/Post (alt)/d.js": "1;\n",
    "Büro & Co/Post-alt/e.js": 'require("../Post (alt)/b");\n',
    "Büro & Co/Post-alt/f.js": "1;\n",
    "注文/a.py": "A = 1\n",
    "注文/b.py": "B = 1\n",
    "支払い/a.py": "A = 1\n",
    "with, comma/x.rb": "1\n",
    "a > b/x.rb": "1\n",
    "a~owner/x.rb": "1\n",
  },
};
