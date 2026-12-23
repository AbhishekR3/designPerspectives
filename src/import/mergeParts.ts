/**
 * The import files that the parts of one level gave, put together into one (Wave 33b, COD-16): by fixed rules, with no LLM, and the
 * same bytes for the same parts and model. `importToDraft` then makes one draft of it. The rules:
 *
 * - Parts count in the order of their numbers. The first value that is not empty wins, field by field; a later part that states another
 *   one is named in a warning. Nothing is left out without one.
 * - Objects are the same by ID, or by name inside one parent (a part that was asked again can have named its object otherwise).
 * - An end of a relationship may be a candidate of the scan (`c2:<name>`, `c3:<folder>`) that another part was to turn into an object:
 *   `MergeOn.resolve` says which object that is.
 * - Relationships are the same by source, target and description (letter case and outer white space ignored). Each half of a `via`
 *   relationship counts on its own, as the importer writes two: a half that is there already is not written again.
 * - Whatever names an object that no part proposes and the model does not have is left out (an earlier part was asked again since), and
 *   so is a relationship between an object and what is inside it (its end was a candidate, which has no place yet).
 * - Key code lies inside the code paths of its object, as a model asks: an entry of a part whose code paths were not the ones kept is left out.
 * - Flows and decisions are the same by title, and name the relationships as they are called in the merged file.
 *
 * Pure: it reads the model and changes nothing. The caller checks the result (`checkImport`), as any import file.
 */

import { keyCodeListText } from "../core/keyCode.js";
import { buildIndex, normpath, pathsCover, storedCodePaths, storedKeyCode, type Index } from "../core/modelEdits.js";
import { lineBreaksAsSpaces, trimSlashes } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import type { FieldError, ImportDecision, ImportEvidence, ImportFile, ImportFlow, ImportObject, ImportRelationship, KeyCodeEntry } from "../shared/types.js";
import { planRelationships, resolveRelRef, type PlannedRel } from "./checks.js";
import { MAX_OBJECTS, MAX_RELATIONSHIPS, pointer } from "./schema.js";

/** The checked import file of one part. */
export interface MergePart {
  index: number;
  file: ImportFile;
}

export interface MergeOn {
  /** The model the merged file is for. */
  workspace: Workspace;
  /** The object a candidate of the scan is, once `objects` (what the parts propose together, the same list each time) are in the model; null: there is none. */
  resolve(candidateId: string, objects: readonly ImportObject[]): string | null;
}

/** Whether an end of a relationship names a candidate of the scan and not an object. */
export const isCandidateId = (id: string): boolean => /^c[23]:/.test(id);

/** What the schema takes at most (schema.ts). */
const MAX_EVIDENCE = 20;
const MAX_LISTED = { flows: 200, decisions: 200, ignore: 2000, questions: 200, assumptions: 200 } as const;

const OBJECT_FIELDS = ["type", "name", "external", "parent", "description", "technologies", "archType", "owner", "codePaths", "keyCode", "confidence"] as const;
const REL_FIELDS = ["description", "technologies", "kind", "viaDescription", "codePaths", "confidence"] as const;

/** A merged object or relationship, and which part gave each of its fields. */
interface Kept<T> {
  value: T;
  from: Map<string, number>;
}
type KeptObject = Kept<ImportObject>;
type KeptRel = Kept<ImportRelationship> & { part: number };

/** One relationship as the importer writes it: a plain one, or a half of a `via` one. */
interface Leg {
  leg: PlannedRel["leg"];
  source: string;
  target: string;
  description: string;
}
interface LegRef {
  kept: KeptRel;
  leg: Leg["leg"];
}

/** What one part's names became: its objects' IDs, and its relationships by the name its flows and decisions use. */
interface Renamed {
  objects: Map<string, string>;
  relationships: Map<string, LegRef[]>;
}

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
const same = (a: unknown, b: unknown): boolean => (typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : JSON.stringify(a) === JSON.stringify(b));
const pairKey = (l: Pick<Leg, "source" | "target">): string => `${l.source}\u0000${l.target}`;
const legKey = (l: Leg): string => `${pairKey(l)}\u0000${l.description.trim().toLowerCase()}`;

const SHOWN = 100;
/** A value as a warning quotes it. */
function quoted(v: unknown): string {
  const list = Array.isArray(v) ? (typeof v[0] === "object" ? keyCodeListText(v) : v.join(", ")) : String(v);
  const chars = [...lineBreaksAsSpaces(list)];
  return JSON.stringify(chars.length > SHOWN ? `${chars.slice(0, SHOWN - 1).join("")}…` : chars.join(""));
}

function legsOf(r: ImportRelationship): Leg[] {
  if (r.via === undefined) return [{ leg: "main", source: r.source, target: r.target, description: r.description }];
  return [
    { leg: "in", source: r.source, target: r.via, description: r.description },
    { leg: "out", source: r.via, target: r.target, description: r.viaDescription ?? "" },
  ];
}

/** How a flow or a decision names a relationship of the file (checks.ts `PlannedRel.key`). */
const nameOfLeg = (r: ImportRelationship, l: Pick<Leg, "source" | "target">): string => r.id ?? `${l.source}--${l.target}`;

/** Where an object is and what it is called there: a file with two of one place would be refused. */
const placeOf = (o: ImportObject): string => JSON.stringify([o.type, o.parent ?? null, o.name.trim()]);

const evidenceKey = (e: ImportEvidence): string => JSON.stringify(e.kind === "file" ? [e.kind, e.path, e.lines ?? null, e.text ?? null] : e.kind === "user" ? [e.kind, e.note] : [e.kind, e.fact]);

class Merger {
  readonly #idx: Index;
  readonly #on: MergeOn;
  readonly #renamed = new Map<number, Renamed>();
  #objects: KeptObject[] = [];
  /** What `resolve` is given: the objects once none is added or left out any more. */
  #proposed: ImportObject[] | null = null;
  #byId = new Map<string, KeptObject>();
  /** The objects by their place and their name there (`placeOf`). */
  readonly #places = new Map<string, KeptObject[]>();
  readonly #rels: KeptRel[] = [];
  /** Warnings with what they are about: where that is in the file is known at the end. */
  readonly #warnings: { message: string; about?: KeptObject | KeptRel; field?: string }[] = [];

  constructor(on: MergeOn) {
    this.#on = on;
    this.#idx = buildIndex(on.workspace);
  }

  #warn(message: string, about?: KeptObject | KeptRel, field?: string): void {
    this.#warnings.push({ message, ...(about ? { about } : {}), ...(field ? { field } : {}) });
  }

  #names(part: number): Renamed {
    const was = this.#renamed.get(part);
    if (was) return was;
    const made: Renamed = { objects: new Map(), relationships: new Map() };
    this.#renamed.set(part, made);
    return made;
  }

  /** Field by field: what `kept` has stays, what it has not is taken. */
  #join<T extends object>(kept: Kept<T> & (KeptObject | KeptRel), given: T, fields: readonly string[], part: number, what: string): void {
    const to = kept.value as Record<string, unknown>;
    const from = given as Record<string, unknown>;
    for (const f of fields) {
      if (isEmpty(from[f])) continue;
      if (isEmpty(to[f])) {
        to[f] = structuredClone(from[f]);
        kept.from.set(f, part);
      } else if (!same(to[f], from[f])) {
        const first = kept.from.get(f)!;
        this.#warn(`Parts ${first} and ${part} give different values for "${f}" of ${what}: ${quoted(to[f])} of part ${first} is kept, ${quoted(from[f])} of part ${part} is left out.`, kept, f);
      }
    }
  }

  #joinEvidence(kept: KeptObject | KeptRel, list: ImportEvidence[] | undefined, what: string): void {
    if (!list?.length) return;
    const has = (kept.value.evidence ??= []);
    const known = new Set(has.map(evidenceKey));
    const more = list.filter((e) => !known.has(evidenceKey(e)) && known.add(evidenceKey(e)));
    const room = Math.max(0, MAX_EVIDENCE - has.length);
    has.push(...structuredClone(more.slice(0, room)));
    if (more.length > room)
      this.#warn(`${what} has more than ${MAX_EVIDENCE} pieces of evidence, the most an import file takes: ${more.length - room} of the parts together are left out.`, kept, "evidence");
  }

  // ---------------------------------------------------------------- objects

  addObjects({ index, file }: MergePart): void {
    const { objects: ids } = this.#names(index);
    for (const given of file.objects) {
      const o: ImportObject = { ...given, ...(given.parent === undefined ? {} : { parent: this.#called(given.parent, index) }) };
      this.#keepName(o, index);
      const kept = this.#byId.get(o.id) ?? this.#sameName(o, index);
      const what = `"${kept?.value.id ?? o.id}"`;
      if (!kept) {
        const { evidence: _evidence, tags, ...rest } = o;
        const made: KeptObject = {
          value: { ...structuredClone(rest), ...(tags ? { tags: { ...tags } } : {}) },
          from: new Map([...OBJECT_FIELDS, ...Object.keys(tags ?? {}).map((g) => `tags/${g}`)].map((f) => [f, index])),
        };
        this.#byId.set(o.id, made);
        this.#objects.push(made);
        this.#placed(made);
        this.#joinEvidence(made, o.evidence, what);
        continue;
      }
      ids.set(o.id, kept.value.id);
      const was = placeOf(kept.value);
      this.#join(kept, o, OBJECT_FIELDS, index, what);
      this.#placed(kept, was);
      for (const [group, v] of Object.entries(o.tags ?? {})) {
        const tags = (kept.value.tags ??= {});
        if (!Object.hasOwn(tags, group)) {
          tags[group] = v;
          kept.from.set(`tags/${group}`, index);
        } else if (tags[group] !== v) {
          const first = kept.from.get(`tags/${group}`)!;
          this.#warn(
            `Parts ${first} and ${index} give ${what} different values of the tag group ${quoted(group)}: ${quoted(tags[group])} of part ${first} is kept, ${quoted(v)} is left out.`,
            kept,
            "tags",
          );
        }
      }
      this.#joinEvidence(kept, o.evidence, what);
    }
  }

  /** Another object the parts before this one gave, with the same name in the same place. */
  #twin(o: ImportObject): KeptObject | undefined {
    return this.#places.get(placeOf(o))?.find((k) => k.value.id !== o.id);
  }

  /** An object is new, or a part said where it is: it was at `was`. */
  #placed(k: KeptObject, was?: string): void {
    const at = placeOf(k.value);
    if (at === was) return;
    if (was !== undefined)
      this.#places.set(
        was,
        this.#places.get(was)!.filter((x) => x !== k),
      );
    const there = this.#places.get(at);
    if (there) there.push(k);
    else this.#places.set(at, [k]);
  }

  /** An object of the model that a part gives a name another part's object has: a file with both would be refused, so it keeps the name it has. */
  #keepName(o: ImportObject, part: number): void {
    const now = this.#idx.elements.get(o.id)?.name;
    if (now === undefined || now.trim() === o.name.trim() || this.#byId.has(o.id)) return;
    const twin = this.#twin(o);
    if (!twin) return;
    this.#warn(`Part ${part} gives "${o.id}" the name ${quoted(o.name)}, which "${twin.value.id}" of part ${twin.from.get("name")} has: "${o.id}" keeps its name, ${quoted(now)}.`);
    o.name = now;
  }

  /** An object of an earlier part with the same name in the same place, under another ID: a file with both would be refused. */
  #sameName(o: ImportObject, part: number): KeptObject | undefined {
    if (this.#idx.elements.has(o.id)) return undefined;
    const twin = this.#twin(o);
    if (twin)
      this.#warn(`Part ${part} calls the ${o.type} ${quoted(o.name)} "${o.id}", part ${twin.from.get("type")} "${twin.value.id}": they are taken as one object, "${twin.value.id}".`, twin, "id");
    return twin;
  }

  #known(id: string): boolean {
    return this.#byId.has(id) || this.#idx.elements.has(id);
  }

  /** What an ID of part `part` is called in the merged file: a part can also name the object of another part, which became one with a third's. */
  #called(id: string, part: number): string {
    const own = this.#names(part).objects.get(id);
    if (own !== undefined || this.#known(id)) return own ?? id;
    for (const { objects } of this.#renamed.values()) if (objects.has(id)) return objects.get(id)!;
    return id;
  }

  /** Key code outside the code paths the merged object has (another part's were kept): a file with it would be refused. */
  dropKeyCodeOutside(): void {
    // As `cleanPaths` and `cleanKeyCode` write them: a part may have written "./api".
    const clean = (p: string) => normpath(p.trim().replace(/\\/g, "/"));
    for (const k of this.#objects) {
      const o = k.value;
      if (!o.keyCode?.length) continue;
      const el = this.#idx.elements.get(o.id);
      const paths = (o.codePaths?.length ? o.codePaths : storedCodePaths(el)).map(clean);
      const stored = storedKeyCode(el);
      const inside = (x: KeyCodeEntry) => !paths.length || pathsCover(paths, clean(x.path)) || stored.some((s) => s.path === clean(x.path) && s.name === x.name);
      const outside = o.keyCode.filter((x) => !inside(x));
      if (!outside.length) continue;
      this.#warn(`The key code ${quoted(outside)} of "${o.id}" (part ${k.from.get("keyCode")}) is left out: it is not inside the code paths ${quoted(paths)}.`, k, "keyCode");
      const left = o.keyCode.filter(inside);
      if (left.length) o.keyCode = left;
      else delete o.keyCode;
    }
  }

  /** Two objects of different parts that map the same code: perhaps one thing under two names. dp cannot tell, so it says so. */
  sayShared(): void {
    const first = new Map<string, KeptObject>();
    for (const k of this.#objects)
      for (const p of k.value.codePaths ?? []) {
        const at = `${k.value.type}\u0000${trimSlashes(p.trim())}`;
        const was = first.get(at);
        if (!was) first.set(at, k);
        else if (was !== k && was.from.get("type") !== k.from.get("type"))
          this.#warn(
            `"${was.value.id}" (part ${was.from.get("type")}) and "${k.value.id}" (part ${k.from.get("type")}) both have the code path ${quoted(p)}. Both are kept; they may be one ${k.value.type}.`,
            k,
            "codePaths",
          );
      }
  }

  /** Objects whose parent no part proposes and the model does not have, and then what was inside them. */
  dropOrphans(): void {
    for (;;) {
      const lost = new Set(this.#objects.filter((k) => k.value.parent !== undefined && !this.#known(k.value.parent)));
      if (!lost.size) return;
      for (const { value: o, from } of lost) {
        this.#warn(`The ${o.type} ${quoted(o.name)} of part ${from.get("type")} is left out: its parent ${quoted(o.parent)} is neither in the answers of the parts nor in the model.`);
        this.#byId.delete(o.id);
      }
      this.#objects = this.#objects.filter((k) => !lost.has(k));
    }
  }

  // ---------------------------------------------------------------- relationships

  /** What an end is in the merged file, or why it is nothing. */
  #end(end: string, part: number): { id: string } | { why: string } {
    const id = this.#called(end, part);
    if (this.#known(id)) return { id };
    if (isCandidateId(end)) {
      this.#proposed ??= this.#objects.map((k) => k.value);
      const found = this.#on.resolve(end, this.#proposed);
      if (found !== null && this.#known(found)) return { id: found };
      return { why: `dp finds no object for the candidate ${quoted(end)}, in the answers of the parts or in the model` };
    }
    return { why: `${quoted(end)} is neither in the answers of the parts nor in the model` };
  }

  addRelationships({ index, file }: MergePart): void {
    const legs = new Map<string, LegRef>();
    const pairs = new Map<string, KeptRel[]>();
    const byId = new Map<string, KeptRel>();
    const enter = (kept: KeptRel) => {
      for (const l of legsOf(kept.value)) {
        legs.set(legKey(l), { kept, leg: l.leg });
        pairs.set(pairKey(l), [...(pairs.get(pairKey(l)) ?? []), kept]);
      }
      if (kept.value.id !== undefined) byId.set(kept.value.id, kept);
    };
    this.#rels.forEach(enter);
    for (const given of file.relationships) {
      const what = `the relationship from ${quoted(given.source)} to ${quoted(given.target)}`;
      const oldNames = legsOf(given).map((l) => nameOfLeg(given, l));
      const names = this.#names(index).relationships;
      const became = (refs: LegRef[]) => oldNames.forEach((n, i) => names.set(n, [...(names.get(n) ?? []), ...(refs[i] ? [refs[i]] : [])]));
      const r = this.#withEnds(given, index);
      if ("why" in r) {
        this.#warn(
          `The relationship ${quoted(given.description)} from ${quoted(given.source)} to ${quoted(given.target)}${given.via === undefined ? "" : ` via ${quoted(given.via)}`} (part ${index}) is left out: ${r.why}.`,
        );
        became([]);
        continue;
      }
      // Labels name an existing relationship by its ID: the same one twice is one relationship, whatever it says.
      const sameId = r.id === undefined ? undefined : byId.get(r.id);
      if (sameId && sameId.value.source === r.source && sameId.value.target === r.target) {
        this.#join(sameId, r, REL_FIELDS, index, `"${r.id}"`);
        this.#joinEvidence(sameId, r.evidence, `"${r.id}"`);
        became([{ kept: sameId, leg: "main" }]);
        continue;
      }
      if (sameId) {
        this.#warn(`Parts ${sameId.part} and ${index} use the ID "${r.id}" for two relationships: the one of part ${index}, from "${r.source}" to "${r.target}", gets another ID.`);
        delete r.id;
      }
      const mine = legsOf(r);
      const there = mine.map((l) => legs.get(legKey(l)));
      for (const [i, t] of there.entries()) {
        if (!t) continue;
        const { kept } = t;
        if (r.id !== undefined && kept.value.id !== undefined && r.id !== kept.value.id) {
          this.#warn(
            `"${kept.value.id}" (part ${kept.part}) and "${r.id}" (part ${index}) would be the same relationship, ${quoted(r.description)} from "${r.source}" to "${r.target}": the one of part ${index} is left out.`,
            kept,
          );
          // Two relationships of the model: what is said of the one is not true of the other.
          continue;
        }
        if (r.id !== undefined && kept.value.via === undefined) byId.set((kept.value.id = r.id), kept);
        if (r.via === undefined && kept.value.via === undefined) this.#join(kept, r, ["technologies", "kind", "codePaths", "confidence"], index, what);
        else this.#sayLost(kept, r, index, mine[i]!);
        this.#joinEvidence(kept, r.evidence, i ? `the relationship from "${r.via}" to "${r.target}"` : what);
      }
      const left = mine.filter((_, i) => !there[i]);
      const added = left.length === mine.length ? this.#add(r, index) : left.length ? this.#add(this.#half(r, left[0]!), index) : null;
      became(mine.map((l, i) => there[i] ?? { kept: added!, leg: added!.value.via === undefined ? "main" : l.leg }));
      if (!added) continue;
      for (const l of left) {
        const other = pairs.get(pairKey(l))?.find((k) => k.part !== index && (k.value.id === undefined || r.id === undefined));
        const said = other && legsOf(other.value).find((o) => pairKey(o) === pairKey(l));
        if (said)
          this.#warn(
            `Parts ${other.part} and ${index} both describe the relationship from "${l.source}" to "${l.target}": ${quoted(said.description)} and ${quoted(l.description)}. Both are kept.`,
            added,
          );
      }
      enter(added);
    }
  }

  /** A half of a `via` relationship cannot take what the other one says: its fields are those of both halves. */
  #sayLost(kept: KeptRel, r: ImportRelationship, part: number, l: Leg): void {
    for (const f of ["technologies", "kind", "codePaths"] as const)
      if (!isEmpty(r[f]) && !same(kept.value[f], r[f]))
        this.#warn(
          `Parts ${kept.part} and ${part} both have the relationship ${quoted(l.description)} from "${l.source}" to "${l.target}", one of them as a half of one with "via": "${f}" of part ${part}, ${quoted(r[f])}, is left out.`,
          kept,
          f,
        );
  }

  /** A relationship with its ends as they are called in the merged file, or why it cannot be in it. */
  #withEnds(r: ImportRelationship, part: number): ImportRelationship | { why: string } {
    const ends = { source: this.#end(r.source, part), target: this.#end(r.target, part), ...(r.via === undefined ? {} : { via: this.#end(r.via, part) }) };
    const lost = Object.values(ends).find((e) => "why" in e);
    if (lost && "why" in lost) return lost;
    const out: ImportRelationship = { ...structuredClone(r), ...Object.fromEntries(Object.entries(ends).map(([k, e]) => [k, (e as { id: string }).id])) };
    if (new Set([out.source, out.target, out.via ?? ""]).size < 3) return { why: `two of its ends are the same object, "${out.source === out.target ? out.source : out.via}"` };
    for (const { source: a, target: b } of legsOf(out))
      for (const [inner, outer] of [
        [a, b],
        [b, a],
      ] as const)
        if (this.#isInside(inner, outer)) return { why: `"${outer}" contains "${inner}", and an element has no relationship with what is inside it` };
    return out;
  }

  /** Whether an object lies in another one, as the merged file places it. A candidate that was named as an end had no place yet. */
  #isInside(id: string, outer: string): boolean {
    const seen = new Set([id]);
    for (let at: string | null | undefined = id; ; seen.add(at)) {
      const o = this.#byId.get(at);
      at = o ? o.value.parent : this.#idx.parentOf(at);
      if (at === outer) return true;
      if (at === undefined || at === null || seen.has(at)) return false;
    }
  }

  /** One half of a `via` relationship whose other half is there already. */
  #half({ via: _via, viaDescription: _viaDescription, ...r }: ImportRelationship, l: Leg): ImportRelationship {
    return { ...r, source: l.source, target: l.target, description: l.description };
  }

  #add(r: ImportRelationship, part: number): KeptRel {
    const { evidence: _evidence, ...rest } = r;
    const kept: KeptRel = { value: rest, from: new Map(REL_FIELDS.map((f) => [f, part])), part };
    this.#rels.push(kept);
    this.#joinEvidence(kept, r.evidence, `the relationship from "${r.source}" to "${r.target}"`);
    return kept;
  }

  // ---------------------------------------------------------------- what names them, and the lists

  /** The name of a relationship of part `part` in the merged file, or null when it is not there (or no longer means one). */
  #relationship(ref: string, part: number, planned: PlannedRel[]): string | null {
    const refs = this.#names(part).relationships.get(ref);
    const names = refs ? new Set(refs.map(({ kept: { value: r }, leg }) => nameOfLeg(r, legsOf(r).find((l) => l.leg === leg) ?? r))) : new Set([ref]);
    const [name] = names;
    return names.size === 1 && "identity" in resolveRelRef(name!, planned, this.#idx) ? name! : null;
  }

  /** Items by title: the first wins; one with the same title and other content is named. */
  #byTitle<T extends { title: string }>(what: string, items: { item: T; part: number }[]): T[] {
    const first = new Map<string, { item: T; part: number }>();
    for (const x of items) {
      const title = x.item.title.trim();
      const was = first.get(title);
      if (!was) first.set(title, x);
      else if (!same(was.item, x.item)) this.#warn(`Parts ${was.part} and ${x.part} both have a ${what} ${quoted(title)}: the one of part ${was.part} is kept, the other is left out.`);
    }
    return [...first.values()].map((x) => x.item);
  }

  #most<T>(list: T[], most: number, what: string): T[] {
    if (list.length > most) this.#warn(`The parts have ${list.length} ${what} together, and an import file takes at most ${most}: the last ${list.length - most} are left out.`);
    return list.slice(0, most);
  }

  result(parts: readonly MergePart[]): { file: ImportFile; warnings: FieldError[] } {
    const objects = this.#most(this.#objects, MAX_OBJECTS, "objects");
    const relationships = this.#most(this.#rels, MAX_RELATIONSHIPS, "relationships");
    const file: ImportFile = {
      schemaVersion: 1,
      level: parts[0]!.file.level,
      objects: objects.map((k) => objectInOrder(k.value)),
      relationships: relationships.map((k) => relationshipInOrder(k.value)),
    };
    const planned = planRelationships(file, this.#idx);
    const each = <T>(read: (f: ImportFile, part: number) => T[]): T[] => parts.flatMap(({ file: f, index }) => read(f, index));

    const flows = this.#byTitle(
      "flow",
      each((f, part) =>
        (f.flows ?? []).flatMap((flow): { item: ImportFlow; part: number }[] => {
          const steps = flow.steps.flatMap((s) => {
            const name = this.#relationship(s.relationship, part, planned);
            if (name === null) this.#warn(`A step of the flow ${quoted(flow.title)} (part ${part}) is left out: the parts together do not have one relationship ${quoted(s.relationship)}.`);
            return name === null ? [] : [{ ...s, relationship: name }];
          });
          if (flow.steps.length && !steps.length) {
            this.#warn(`The flow ${quoted(flow.title)} (part ${part}) is left out: none of its steps is left.`);
            return [];
          }
          return [{ item: { ...flow, steps }, part }];
        }),
      ),
    );
    const decisions = this.#byTitle(
      "decision",
      each((f, part) =>
        (f.decisions ?? []).map((d) => {
          if (!d.affects) return { item: d, part };
          const affects = d.affects.flatMap((a) => {
            const element = this.#end(a, part);
            const name = "id" in element ? element.id : this.#relationship(a, part, planned);
            if (name === null) this.#warn(`The decision ${quoted(d.title)} (part ${part}) no longer names ${quoted(a)}: it is neither in the answers of the parts nor in the model.`);
            return name === null ? [] : [name];
          });
          return { item: { ...d, affects: [...new Set(affects)] } as ImportDecision, part };
        }),
      ),
    );
    const lines = (k: "ignore" | "questions" | "assumptions"): string[] => {
      const seen = new Set<string>();
      return this.#most(
        each((f) => f[k] ?? []).filter((x) => x.trim() !== "" && !seen.has(x.trim()) && !!seen.add(x.trim())),
        MAX_LISTED[k],
        k === "ignore" ? "ignored paths" : k,
      );
    };
    const [promptVersion, other] = new Set(parts.map((p) => p.file.promptVersion));
    const lists = {
      flows: this.#most(flows, MAX_LISTED.flows, "flows"),
      decisions: this.#most(decisions, MAX_LISTED.decisions, "decisions"),
      ignore: lines("ignore"),
      questions: lines("questions"),
      assumptions: lines("assumptions"),
    };
    return {
      file: { ...file, ...(promptVersion !== undefined && other === undefined ? { promptVersion } : {}), ...Object.fromEntries(Object.entries(lists).filter(([, l]) => l.length)) },
      warnings: this.#warnings.map(({ message, about, field }) => ({ pointer: this.#pointer(about, field), message })),
    };
  }

  #pointer(about: KeptObject | KeptRel | undefined, field: string | undefined): string {
    if (!about) return "";
    const o = this.#objects.indexOf(about as KeptObject);
    const r = o < 0 ? this.#rels.indexOf(about as KeptRel) : -1;
    if (o < 0 && r < 0) return "";
    const at = o < 0 ? pointer("/relationships", r) : pointer("/objects", o);
    return field ? pointer(at, field) : at;
  }
}

/** The fields in the schema's order, so the file does not depend on the order each part wrote them in. */
function objectInOrder({ id, type, name, external, parent, description, technologies, archType, owner, tags, codePaths, keyCode, evidence, confidence }: ImportObject): ImportObject {
  return defined({ id, type, name, external, parent, description, technologies, archType, owner, tags, codePaths, keyCode, evidence, confidence });
}
function relationshipInOrder({ id, source, target, description, technologies, kind, via, viaDescription, codePaths, evidence, confidence }: ImportRelationship): ImportRelationship {
  return defined({ id, source, target, description, technologies, kind, via, viaDescription, codePaths, evidence, confidence });
}
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** The parts' files as one, for the model `on` has (see above), and what was changed or left out to make it. */
export function mergeParts(parts: readonly MergePart[], on: MergeOn): { file: ImportFile; warnings: FieldError[] } {
  if (!parts.length) throw new Error("There is no part to merge.");
  const inOrder = [...parts].sort((a, b) => a.index - b.index);
  const m = new Merger(on);
  for (const p of inOrder) m.addObjects(p);
  m.dropOrphans();
  m.dropKeyCodeOutside();
  m.sayShared();
  for (const p of inOrder) m.addRelationships(p);
  return m.result(inOrder);
}
