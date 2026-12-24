/**
 * The cards that come from BMO (COD-17, Wave 15b): what BMO found and dp did not, and BMO's questions on the checklist. Pure. They
 * stand behind dp's own cards and are never given to dp's lists, so nothing of dp's changes with them.
 *
 * What an answer would write is on its card, all of it: the values as fields, the code paths and what BMO points to beside them.
 * What cannot be shown now (a path the intake closed since) is not in the proposal either, so it is not stored and not built.
 */

import { cleanPaths, ModelError } from "../core/modelEdits.js";
import { cleanRel } from "../core/codeFiles.js";
import { BUILT_IN_DOTS } from "../core/dotPaths.js";
import { lineBreaksAsSpaces, ONE_LINE_BAD } from "../core/util.js";
import {
  DONT_KNOW,
  REJECTED_IN_REVIEW,
  type ChecklistItem,
  type ImportEvidence,
  type ImportObjectType,
  type InterviewAnswer,
  type InterviewCard,
  type InterviewEnd,
  type InterviewFromBmo,
} from "../shared/types.js";
import { KIND_OF } from "./checks.js";
import type { BmoFound } from "./interview.js";
import { elementFor, make, onMainId, sawFacts, saysWhat, type Make, type PlannedCard, type SectionBuild } from "./interviewCards.js";
import { bmoIds, cardIds, familyOf, LABEL_CHARS, NAME_CHARS, PEOPLE, readBmoId, TECHNOLOGY_CHARS, TEXT_CHARS, type OptionSource } from "./interviewFamilies.js";
import { goneName, type Ground } from "./interviewGround.js";
import { SAW } from "./interviewTexts.js";

const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

/** A card shows at most this many of BMO's cites, and the answer keeps no other. */
export const CITES_MAX = 8;

/** What one card is made of: an answer that said yes, else what BMO found in its newest look. */
type Known = Pick<BmoFound, "bmo" | "values" | "unsure" | "ends">;

/** The kinds of thing a section can hold. An answer from a file somebody changed by hand can say anything. */
const kindsOf = (section: string): readonly ImportObjectType[] => (section === "c1" ? ["person", "system"] : section === "c2" ? ["container"] : ["component"]);

/**
 * The answer that says what to make: a "yes", also one that was rejected in a review since. Any other answer holds the choice
 * alone, so its card is named from its ID.
 */
function kept(a: InterviewAnswer | undefined): Known | null {
  if (!a?.bmo || !(a.choice === "yes" || a.choice === REJECTED_IN_REVIEW)) return null;
  return { bmo: a.bmo, values: Object.fromEntries(Object.entries(a.values ?? {}).filter((x): x is [string, string] => typeof x[1] === "string")) };
}

/** Nobody wants what BMO found here. A thing of that name that came to the model since is another one, so nothing ends at it. */
export const saidNo = (file: Ground["i"]["file"], card: string): boolean => own(file.answers, card)?.choice === "no" && readBmoId(card)?.kind === "object";

// ---------------------------------------------------------------- what may be shown

interface Shown {
  codePaths: string[];
  cites: Exclude<ImportEvidence, { kind: "user" }>[];
  saw: InterviewCard["saw"];
}

/** What of its paths may be shown now. null: it has some, and every one is closed, so there is nothing to ask about. */
function shownOf(g: Ground, bmo: InterviewFromBmo): Shown | null {
  const out: Shown = { codePaths: [], cites: [], saw: [] };
  let closed = 0;
  for (const p of bmo.kind === "object" ? (bmo.codePaths ?? []) : []) {
    let rel: string | undefined;
    try {
      [rel] = cleanPaths([p]);
    } catch (e) {
      if (!(e instanceof ModelError)) throw e; // outside the code folder, or hidden
    }
    if (rel === undefined || !g.open.folder(rel)) closed++;
    else if (!out.codePaths.includes(rel)) out.codePaths.push(rel);
  }
  for (const c of bmo.cites ?? []) {
    if (c.kind === "scan") {
      const f = g.fact(c.fact);
      if (f === "closed") closed++;
      if (f === null || f === "closed") continue;
      out.cites.push(c);
      out.saw.push(...sawFacts([f], g.i.rootName));
      continue;
    }
    const rel = cleanRel(c.path);
    if (!rel || !BUILT_IN_DOTS.file(rel) || !g.open.file(rel)) {
      closed++;
      continue;
    }
    out.cites.push({ ...c, path: rel });
    out.saw.push({ text: lineBreaksAsSpaces(c.text ?? "") || SAW.cite, path: rel, ...(c.lines ? { line: c.lines[0] } : {}) });
  }
  if (closed && !out.codePaths.length && !out.cites.length) return null;
  return { ...out, cites: out.cites.slice(0, CITES_MAX), saw: out.saw.slice(0, CITES_MAX) };
}

/** A value as a prefill: one a person could type in that field. Left out: one that is too long, or says nothing. */
function prefill(values: Known["values"], key: string): string {
  const text = lineBreaksAsSpaces(own(values, key) ?? "")
    .replace(new RegExp(ONE_LINE_BAD.source, "g"), " ")
    .trim();
  if (key === "name") return text.slice(0, NAME_CHARS);
  if (key === "label" && !saysWhat(text)) return "";
  return text.length > { description: TEXT_CHARS, technology: TECHNOLOGY_CHARS, label: LABEL_CHARS }[key as "description" | "technology" | "label"] ? "" : text;
}

const filled = (known: Known, ...keys: string[]): Make["fields"] =>
  Object.fromEntries(
    keys.map((k) => {
      const value = prefill(known.values, k);
      return [`yes.${k}`, value ? { value } : {}];
    }),
  );

// ---------------------------------------------------------------- the ends of a line

/** Where the section's lists look for a name. */
const NAMED_IN: readonly OptionSource[] = ["ends", "systems", "components", "stores", "callers"];

/** The ends of lines of one section: what each is on main, and what to call it. */
class Ends {
  readonly #labels = new Map<string, string>();
  /** Cards of this section that are on main without an entry in `made` (dp found the thing there by its name). */
  readonly #onMain: ReadonlyMap<string, string>;

  constructor(
    private readonly g: Ground,
    private readonly build: SectionBuild,
    /** What the cards of BMO call the things they are about. */
    private readonly named: ReadonlyMap<string, string>,
  ) {
    for (const source of NAMED_IN) for (const o of build.lists.all(source)) if (!this.#labels.has(o.id)) this.#labels.set(o.id, o.label);
    this.#onMain = new Map(build.cards.flatMap((c) => (c.onMain?.id === undefined ? [] : [[c.card.id, c.onMain.id] as const])));
  }

  idOf(ref: string): string | undefined {
    if (ref === "own") return this.g.own.id ?? undefined;
    const at = this.build.listedAs(ref);
    const card = at.replace(/^card:/, "");
    if (saidNo(this.g.i.file, card)) return undefined;
    return onMainId(this.g, at) ?? (at === card ? undefined : (elementFor(this.g, card, "person", "softwareSystem", "container", "component")?.id ?? this.#onMain.get(card)));
  }

  /** Where the line ends today: the question about the code as a whole gives way to one about the top folder. */
  now(ref: InterviewEnd): InterviewEnd {
    return ref === `card:${cardIds.root}` ? (this.build.listedAs(ref) as InterviewEnd) : ref;
  }

  nameOf(ref: string): string {
    if (ref === "own") return this.g.own.name || this.g.i.rootName;
    // By its ID: what is there under that name now is something else.
    if (saidNo(this.g.i.file, ref.replace(/^card:/, ""))) return goneName(ref, this.g.i.model);
    const id = this.idOf(ref);
    const onMain = id === undefined ? undefined : this.g.model.byId.get(id)?.name;
    const card = ref.replace(/^card:/, "");
    const person = familyOf(card)?.parts.person;
    const said = onMain ?? this.#labels.get(this.build.listedAs(ref)) ?? this.named.get(card);
    return said ?? (person === undefined ? goneName(ref, this.g.i.model) : (own(PEOPLE, person)?.name ?? person));
  }

  /** An end as the ID of a line has it: the ID of something on main, `own`, or the slug of a name (BMO's own finds have a card for it). */
  nameIn(section: string, slug: string): string {
    if (slug === "own") return this.nameOf("own");
    return this.g.model.byId.get(slug)?.name ?? this.named.get(`bmo:${section}:object:${slug}`) ?? slug;
  }
}

// ---------------------------------------------------------------- the cards of a section

/**
 * What BMO found in a section and dp did not. `open`: the section takes answers, so what nobody has answered yet is asked. One that
 * is answered is there with or without BMO's file. Things first, then lines, each by ID, so that no row moves when it is answered.
 */
export function bmoCards(section: string, g: Ground, build: SectionBuild, open: boolean): PlannedCard[] {
  const found = new Map<string, Known>();
  for (const f of own(g.i.bmo?.found ?? {}, section) ?? []) {
    const id = readBmoId(f.id);
    // The page and the answers read the ID back, so it has to be one of this section and say what the thing is.
    if (id && id.kind === f.bmo.kind && id.section === section && !found.has(f.id)) found.set(f.id, f);
  }
  const answered = g.bmoAnswered.get(section) ?? [];
  const ids = [...new Set([...answered, ...(open ? found.keys() : [])])];
  if (!ids.length) return [];
  const known = new Map(ids.map((id) => [id, kept(own(g.i.file.answers, id)) ?? found.get(id) ?? null] as const));
  const named = new Map([...known].flatMap(([id, k]) => (k?.bmo.kind === "object" ? [[id, prefill(k.values, "name") || k.bmo.name] as const] : [])));
  let ends: Ends | null = null;
  return ids.flatMap((id): PlannedCard[] => {
    const k = known.get(id)!;
    const ref = readBmoId(id)!;
    if (ref.kind === "object") return objectCard(section, g, id, ref.slug, k);
    return ref.kind === "line" ? lineCard(section, g, id, ref, k, (ends ??= new Ends(g, build, named))) : [];
  });
}

function objectCard(section: string, g: Ground, id: string, slug: string, k: Known | null): PlannedCard[] {
  const { bmo } = k ?? {};
  if (!k || bmo?.kind !== "object" || !kindsOf(section).includes(bmo.type)) return [make(section, { id, variant: "answered", words: { name: slug }, name: slug, place: { rank: 0 } })];
  const shown = shownOf(g, bmo);
  if (!shown) return [];
  const name = prefill({ name: bmo.name }, "name");
  if (!name) return [];
  const el = elementFor(g, id, KIND_OF[bmo.type]);
  // A person and a system have no technology in the model: a draft with one is refused.
  const technology = bmo.type === "container" || bmo.type === "component" ? filled(k, "technology") : { "yes.technology": null };
  const what = { person: "person", system: bmo.external ? "outside system" : "system", container: "part", component: "component" }[bmo.type];
  const p = make(section, {
    id,
    variant: k.unsure ? "unsure" : "only",
    words: { what, name },
    name,
    saw: shown.saw,
    fields: { ...filled(k, "name", "description"), ...technology },
    proposal: {
      base: name,
      object: { type: bmo.type, name, ...(bmo.external ? { external: true } : {}), technologies: [], codePaths: shown.codePaths },
      now: {},
      evidence: shown.cites,
    },
    ...(el ? { onMain: { id: el.id, name: el.name } } : {}),
    place: { rank: 0 },
  });
  return [shown.codePaths.length ? { ...p, card: { ...p.card, codePaths: shown.codePaths } } : p];
}

function lineCard(section: string, g: Ground, id: string, ref: { from: string; to: string }, k: Known | null, ends: Ends): PlannedCard[] {
  const { bmo } = k ?? {};
  if (!k || bmo?.kind !== "line") return [make(section, { id, variant: "answered", words: { a: ends.nameIn(section, ref.from), b: ends.nameIn(section, ref.to) }, place: { rank: 1 } })];
  const shown = shownOf(g, bmo);
  if (!shown) return [];
  const [a, b] = [ends.idOf(bmo.from), ends.idOf(bmo.to)];
  const there = a === undefined || b === undefined ? undefined : g.model.lines(a, b)[0];
  return [
    make(section, {
      id,
      variant: k.unsure ? "unsure" : "only",
      words: { a: k.ends?.from || ends.nameOf(bmo.from), b: k.ends?.to || ends.nameOf(bmo.to) },
      saw: shown.saw,
      fields: filled(k, "label", "technology"),
      proposal: { base: "", line: { from: ends.now(bmo.from), to: ends.now(bmo.to), technologies: [] }, now: {}, evidence: shown.cites },
      ...(there ? { onMain: { id: there.id } } : {}),
      place: { rank: 1 },
    }),
  ];
}

/**
 * What the server stores beside a "yes" (`InterviewAnswer.bmo`), or null for any other card. It is read off the proposal, so it
 * holds what the card shows and nothing else.
 */
export function fromBmo(card: string, p: PlannedCard["proposal"] | undefined): InterviewFromBmo | null {
  const key = familyOf(card)?.family.key;
  const cites = p?.evidence.flatMap((e) => (e.kind === "user" ? [] : [e])) ?? [];
  const pointed = cites.length ? { cites } : {};
  if (key === "bmo:line" && p?.line) return { kind: "line", from: p.line.from, to: p.line.to, ...pointed };
  if (key !== "bmo:object" || !p?.object) return null;
  const { type, name, external, codePaths } = p.object;
  return { kind: "object", type, name, ...(external ? { external } : {}), ...(codePaths.length ? { codePaths } : {}), ...pointed };
}

// ---------------------------------------------------------------- BMO's questions

/** What an item of the checklist says as an answer to its card. null: nobody has decided. */
function itemAnswer(item: ChecklistItem): InterviewAnswer | null {
  const by = item.doneBy ?? item.answeredBy ?? null;
  const at = item.doneAt ?? item.answeredAt ?? item.at;
  if (item.status === "open") return null;
  if (item.status === "skipped") return { choice: DONT_KNOW, by, at };
  const choice = item.kind === "question" ? "answer" : item.status === "wrong" ? "no" : "yes";
  return { choice, ...(item.answer && choice !== "yes" ? { values: { text: item.answer } } : {}), by, at };
}

/**
 * BMO's questions and assumptions, as cards. The checklist has them and their answers: the page answers one there, so interview.json
 * never holds a word of them. A text somebody wrote at an item without closing it is filled in.
 */
export function checkCards(items: readonly ChecklistItem[]): InterviewCard[] {
  return items.flatMap((item): InterviewCard[] => {
    const id = bmoIds.check(item.id);
    if (item.source !== "bmo" || (item.kind !== "question" && item.kind !== "assumption") || !readBmoId(id)) return [];
    const said = item.answer ? { value: item.answer } : {};
    const { card } = make("bmo", { id, variant: item.kind, words: { text: item.text }, fields: { "answer.text": said, "no.text": said } });
    const answer = itemAnswer(item);
    const state = answer === null ? "open" : answer.choice === DONT_KNOW ? "unknown" : "answered";
    return [{ ...card, of: "-", state, ...(answer ? { answer } : {}), via: "checklist" }];
  });
}
