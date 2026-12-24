/**
 * The answers whose question is gone (COD-17): nothing in the scan or on main is what they were about, so no card shows them and no
 * draft uses them. The page lists them under "Answers without a question". Pure.
 *
 * An answer about something else (a line, a description, an owner, the files to open first) is gone when that thing is, or when what
 * the question rests on is: the import of a line, the rule of an owner. Not gone is one that can come back by an answer: what the
 * intake closes, what another answer took or turned down, a level nobody looks at now, and a thing somebody deleted from main while
 * the question that made it is still there.
 */

import { REJECTED_IN_REVIEW, type InterviewAnswer, type InterviewCard, type InterviewDropped } from "../shared/types.js";
import type { InterviewObject } from "./interview.js";
import {
  addressSettings,
  buildSection,
  claimRank,
  callerOf,
  codeFolder,
  elementFor,
  filesIn,
  foldersOut,
  hasSeveralFiles,
  isIgnored,
  isReadyMade,
  layerGroups,
  onMainId,
  packageCards,
  settingsIn,
  startedIn,
  startsBelow,
  ticksIn,
  withPieces,
} from "./interviewCards.js";
import { cardIds, familyOf, nameSlug, PEOPLE, rowCard, rowIn, standingOf, typedThings, type CardRef, type FamilyKey, type TypedThing } from "./interviewFamilies.js";
import { cleanPath, cmp, evidenceIndex, idsNamed, isReadable, lastName, partKey, push, TOP, upward, type EvidenceIndex, type Ground, type ScannedPart } from "./interviewGround.js";
import { matchService } from "./knownServices.js";
import { knownBy } from "./interviewState.js";
import { openPaths } from "./openOnly.js";
import { ownersOf } from "./ownerRules.js";

const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const textIn = (a: InterviewAnswer | undefined, key: string): string => ((v) => (typeof v === "string" ? v : ""))(a?.values?.[key]);
function add<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
  const there = map.get(key);
  if (there) there.add(value);
  else map.set(key, new Set([value]));
}

type Level = "c2" | "c3";
const KIND: Readonly<Record<Level, InterviewObject["kind"]>> = { c2: "container", c3: "component" };
/** The name a section has for a picked thing today (`SectionBuild.listedAs`). */
type ListedAs = (ref: string) => string;

/**
 * The answers whose question is gone. `shown`: the cards of the plan, with their states. `listedAs`: the names its open sections have
 * for things. What was said of one thing is one entry, with the answer about the thing itself first.
 */
export function droppedOf(g: Ground, shown: ReadonlyMap<string, InterviewCard["state"]>, listedAs: ReadonlyMap<string, ListedAs>): InterviewDropped[] {
  const { answers } = g.i.file;
  const hidden = Object.keys(answers).filter((id) => !shown.has(id));
  if (!hidden.length) return [];
  const found = new Found(g, shown, listedAs);
  const rests = rowsAskedAbout(shown.keys());
  const things = new Map<string, string[]>();
  for (const id of hidden.sort(cmp)) {
    // The plan still asks something of what its rows named.
    if (rests.has(id) || found.has(id)) continue;
    const thing = found.goneWith(id);
    things.set(thing, id === thing ? [id, ...(things.get(thing) ?? [])] : [...(things.get(thing) ?? []), id]);
  }
  return [...things.values()]
    .map(([id, ...also]): InterviewDropped => {
      const a = answers[id!]!; // the lists above hold keys of `answers`, one at least
      return { id: id!, choice: a.choice, by: a.by, at: a.at, ...(also.length ? { also } : {}), ...(found.lacksCode(id!) ? { noCode: true } : {}) };
    })
    .sort((a, b) => cmp(a.id, b.id));
}

/** The answers with a row that a card of the plan asks about: the answer is what that card rests on. */
function rowsAskedAbout(shown: Iterable<string>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const id of shown) {
    const { object, from, to } = familyOf(id)?.parts ?? {};
    for (const x of [object, ...[from, to].map((end) => end && `${id.slice(0, 3)}${end}`)]) {
      const card = x ? rowCard(x) : null;
      if (card !== null) out.add(card);
    }
  }
  return out;
}

/** The questions that draw the line between a thing of main and our own system again. That of a person asks nothing once main has them. */
const DRAWS: ReadonlySet<FamilyKey> = new Set(["c1:system", "c1:host", "c1:var", "c1:dep", "c1:webhook"]);

/** Whose the code right at a path is, by their names. `stays`: the elements of main, whose code no answer takes away, or a test tool's. */
interface Owners {
  ids: Set<string>;
  stays: Set<string>;
}

/** Whether what a question is about is still there. */
class Found {
  /** The whole scan: what the intake closes is not gone. */
  readonly #ev: EvidenceIndex;
  /** `g` with the whole scan. */
  readonly #all: Ground;
  readonly #known = new Map<string, boolean>();
  /** Model ID to the cards and rows that stand for it: what the interview made it from, and what the analysis takes for it. */
  readonly #cardsOf = new Map<string, Set<string>>();
  /** The parts the scan has, without those that the intake closes: what has these takes the place of a question about the same code. */
  readonly #parts: readonly ScannedPart[];
  #packages: ReadonlySet<string> | null = null;
  /** The folders below which the scan looked for parts of a container. */
  #looked: ReadonlySet<string> | null = null;
  #open: ReturnType<typeof openPaths> | null = null;
  #roots: ReadonlySet<string> | null = null;
  #settings: ReadonlySet<string> | null = null;
  #files: ReadonlySet<string> | null = null;
  #into: ReadonlyMap<string, string> | null = null;
  #code: { tops: ReadonlyMap<string, readonly string[]>; starts: ReadonlySet<string | null>; onMain: ReadonlySet<string>; packages: ReadonlySet<string> } | null = null;
  #withCode: ReadonlySet<string> | null = null;
  readonly #looseIn = new Map<string, readonly string[]>();
  #inPackages: ReadonlyMap<string, readonly string[]> | null = null;
  readonly #lines: Partial<Record<Level, ReadonlySet<string>>> = {};
  readonly #names = new Map<string, ListedAs>();

  constructor(
    private readonly g: Ground,
    private readonly shown: ReadonlyMap<string, InterviewCard["state"]>,
    listedAs: ReadonlyMap<string, ListedAs>,
  ) {
    this.#ev = g.i.evidence === g.i.open ? g.ev : evidenceIndex(g.i.evidence);
    this.#all = { ...g, ev: this.#ev };
    this.#parts = [...this.#ev.parts.values()].filter((p) => !isIgnored(g, p.id));
    for (const [key, id] of Object.entries(g.i.file.made)) if (!key.startsWith("el:")) add(this.#cardsOf, id, key);
    for (const c of g.candidates.values()) if (c.status === "accepted" && c.matchedBy !== undefined) add(this.#cardsOf, c.matchedBy, c.id);
    for (const [section, names] of listedAs) this.#names.set(section, names);
  }

  /** What the question with this ID is about. */
  has(id: string): boolean {
    const known = this.#known.get(id);
    if (known !== undefined) return known;
    // interview.json can be changed by hand: a thing that is there because of itself is not there.
    this.#known.set(id, false);
    const ref = familyOf(id);
    // The answer of a later dp says nothing here.
    const there = ref === null || this.#card(id, ref);
    this.#known.set(id, there);
    return there;
  }

  /** What went, and the question `id` with it: the container it asks about, the thing it asks something of, else what it is about itself. */
  goneWith(id: string): string {
    const container = this.#askedIn(id);
    return container !== undefined && !this.#container(container) ? `c3:ask:${container}` : (familyOf(id)?.parts.object ?? id);
  }

  /** It is about a container that main has and the code does not, by its code paths: a path that is put right brings the question back. */
  lacksCode(id: string): boolean {
    const container = this.#askedIn(id);
    return container !== undefined && this.g.model.byId.has(container) && !this.#container(container);
  }

  /** The container that a question has in its ID. */
  #askedIn(id: string): string | undefined {
    const object = familyOf(id)?.parts.object ?? id;
    return familyOf(rowCard(object) ?? object)?.parts.container;
  }

  #answer(id: string): InterviewAnswer | undefined {
    return own(this.g.i.file.answers, id);
  }

  #card(id: string, { family, parts }: CardRef): boolean {
    const { g } = this;
    const ev = this.#ev;
    const { system = "", folder = "", object = "" } = parts;
    switch (family.key) {
      case "c1:system":
        // One a person named for a package: the scan has it under that name from the next time on.
        return ev.systems.has(system) || ev.more.unknownDependencies.some((d) => matchService(d.ecosystem, d.name, g.i.intake.services)?.system === system);
      case "c1:host":
        return ev.hosts.has(parts.host!);
      case "c1:var":
        this.#settings ??= new Set(addressSettings(this.#all).map(([name]) => name));
        return this.#settings.has(parts.variable!);
      case "c1:webhook":
        return ev.webhooks.has(parts.route!);
      case "c1:dep":
        return this.#package(`${parts.ecosystem}:${parts.name}`);
      case "c1:deps": {
        // What it says of a package holds as long as that one is there, whichever card asks about it now.
        const items = ticksIn(this.#answer(id)?.values?.items);
        this.#roots ??= new Set(packageCards(ev).keys());
        return this.#roots.has(id) || [...(items?.yes ?? []), ...(items?.no ?? [])].some((p) => this.#package(p));
      }
      case "c1:person": {
        // One a person typed: the key is made of its name.
        const who = ticksIn(this.#answer("about:users")?.values?.who);
        return Object.hasOwn(PEOPLE, parts.person!) || [...(who?.yes ?? []), ...(who?.no ?? [])].some((u) => u.startsWith("new:") && nameSlug(u.slice(4).trim()).replaceAll("~", "-") === parts.person);
      }
      case "c1:~line":
        return this.has(object) && !this.#overtaken(id, object);
      case "c2:part":
        return ev.parts.has(id) || this.#isShut(id);
      case "c2:shared":
        return ev.shared.some((s) => s.what === parts.shared);
      case "c2:root":
        // Asked while no part has code of its own: another answer can say so of a part, but not of one that is on main.
        return ev.sources.files.length > 0 && this.#parts.every((p) => isReadyMade(g, p) || !this.#element(p.id) || ["no", "library", "same"].includes(this.#answer(p.id)?.choice ?? ""));
      case "c2:folder":
        return this.#folder(folder);
      case "c2:from":
        return ev.systems.has(system) && !this.#parts.some((p) => g.product(p)?.system === system);
      case "c2:uses":
        return this.#atOwn(parts.person!, false);
      case "c2:touch":
        return this.#atOwn(parts.element!, true);
      case "c3:part":
        // One that is left out by its name comes back by the answer about the folders.
        return ev.folders.has(folder) || ev.more.skippedComponents.some((f) => f.path === folder) || this.#unseen(folder) || this.#isShut(id);
      case "c3:choose":
        return this.#severalContainers();
      case "c3:layers":
        return this.#layers(parts.parent!).length > 0;
      case "c2:line":
        return this.#line("c2", id, parts.from!, parts.to!);
      case "c3:line":
        return this.#line("c3", id, parts.from!, parts.to!);
      case "~about":
        // What the shared catalog says of a linked copy is not asked here.
        return this.#object(object) && !this.#isAnother(object) && !this.#element(object)?.linked && !this.#overtaken(id, object);
      case "~owner": {
        if (!this.#object(object) || this.#isAnother(object)) return false;
        if (this.#isShut(object)) return true;
        const at = this.#folderOf(object);
        if (at === undefined || at === null) return at === undefined;
        const owner = ownersOf(ev.more.ownerRules, at)?.owners[0];
        // What is in no draft yet has the owner of its container by itself.
        return owner !== undefined && (!!this.#element(object) || !object.startsWith("c3:") || this.#homeOf(object)?.owner !== owner);
      }
      case "c3:~files": {
        if (!this.#object(object) || this.#isAnother(object)) return false;
        if (this.#isShut(object) || this.#unseen(familyOf(object)?.parts.folder ?? "")) return true;
        const paths = this.#pathsOf(object);
        return !paths || !!this.#element(object)?.keyCode.length || hasSeveralFiles(ev, paths);
      }
      case "~label":
        return g.i.model.relationships.some((r) => r.id === parts.relationship);
      case "standing":
        return parts.container === undefined || this.#container(parts.container);
      case "bmo:object":
      case "bmo:line":
        return !parts.section!.startsWith("c3:") || this.#container(parts.section!.slice(3));
      case "about:folders":
        // What it left out stands in the intake, and this answer says nothing more of it.
        return foldersOut(this.#all).listed.size > 0 || !Object.keys(this.#answer(id)?.values?.folders ?? {}).length;
      default:
        // Step 1 and the callers: only another answer takes these away.
        return true;
    }
  }

  // ---- things

  /** A package dp does not know, or one it knows by what the answer to its question says: that one is asked about as a system. */
  #package(p: string): boolean {
    this.#packages ??= new Set(this.#ev.more.unknownDependencies.map((d) => `${d.ecosystem}:${d.name}`));
    if (this.#packages.has(p)) return true;
    // Another package of the same service can have it in the scan still.
    const known = knownBy(`c1:dep:${p}`, this.#answer(`c1:dep:${p}`));
    return known !== null && this.has(cardIds.system(known.system));
  }

  /** The system a package is asked about as, since a scan knows it by the answer to its question. */
  #knownAs(card: string): string | null {
    const known = knownBy(card, this.#answer(card));
    return known && this.#ev.systems.get(known.system)?.some((f) => f.kind === "service-dependency" && f.name === known.name) ? cardIds.system(known.system) : null;
  }

  /** What was said of the line or in words of such a package goes with it at a scan (`movedToSystems`), but not over what somebody said of the system. */
  #overtaken(id: string, object: string): boolean {
    const to = this.#knownAs(object);
    if (to === null) return false;
    if (id === cardIds.line(object)) return (this.#answer(cardIds.line(to))?.at ?? "") >= (this.#answer(id)?.at ?? "");
    const there = this.#answer(to);
    // Main has a description of the system.
    if (this.shown.get(to) === "inModel" && !this.shown.has(cardIds.about(to))) return true;
    return !!this.#answer(cardIds.about(to)) || (there?.choice === "yes" && !!textIn(there, "description") && there.taken?.description !== "scan");
  }

  /** A folder that the scan did not look into for parts: it has code, and no container that the scan knew has it. */
  #unseen(folder: string): boolean {
    this.#looked ??= new Set(this.#ev.more.inputs.roots);
    return this.#ev.sources.direct(folder) > 0 && ![...upward(folder)].some((p) => p !== folder && this.#looked!.has(p));
  }

  /**
   * The intake closes the code of a thing, so a scan has nothing of it until that is open again. What goes by a name (a system, a
   * package) can be behind a closed path too, and nothing tells: the page says that such an answer counts again when its thing is back.
   */
  #isShut(id: string): boolean {
    const { mustNotOpen, scope } = this.g.i.intake;
    if (!mustNotOpen.length && !scope.exclude.length && !scope.include.length) return false;
    const { folder } = (this.#open ??= openPaths(this.g.i.intake));
    const shut = (p: string): boolean => !folder(p);
    if (id.startsWith("el:")) {
      const paths = this.g.model.byId.get(id.slice(3))?.codePaths.map(cleanPath) ?? [];
      return paths.length > 0 && paths.every(shut);
    }
    if (rowIn(id) !== null) return shut(rowIn(id)!) && ticksIn(this.#answer(rowCard(id) ?? "")?.values?.files)?.yes.includes(rowIn(id)!) === true;
    const { family, parts } = familyOf(id) ?? {};
    if (family?.key === "c2:part") return !this.#ev.parts.has(id) && this.g.i.evidence.files.skipped.some(({ path: p }) => shut(p) && cardIds.part(partKey(lastName(p))) === id);
    return parts?.folder !== undefined && shut(parts.folder);
  }

  /** A folder with code that no file starts, or a package inside another part. Once something starts there, the question is about that part. */
  #folder(dir: string): boolean {
    const { tops, packages, onMain, starts } = this.#codeAt;
    if (this.#isShut(cardIds.folder(dir))) return true;
    if (!packages.has(dir)) return tops.has(dir);
    if (onMain.has(dir) || [...onMain, ...starts].some((p) => p?.startsWith(`${dir}/`))) return true;
    return tops.get(dir)?.some((f) => !this.#isOurs(f)) || (this.#loose(dir).length > 0 && this.#isInside(dir));
  }

  /** The files of a folder that its card asks about: no container of main has them, or only one that has the folder as part of a larger one. */
  #loose(dir: string): readonly string[] {
    let there = this.#looseIn.get(dir);
    if (!there) this.#looseIn.set(dir, (there = this.#looseOf(dir)));
    return there;
  }

  #looseOf(dir: string): readonly string[] {
    const { tops, packages, starts, onMain } = this.#codeAt;
    const open = tops.get(dir)?.filter((f) => !this.#isOurs(f)) ?? [];
    if (open.length || !packages.has(dir) || onMain.has(dir)) return open;
    this.#inPackages ??= filesIn([...packages], this.#ev.sources.files, (at) => starts.has(at) || onMain.has(at));
    return this.#inPackages.get(dir) ?? [];
  }

  /** Something around a package has its code, or an answer can make that so: only then is it asked whether the package is a part of its own. */
  #isInside(dir: string): boolean {
    const { starts, onMain } = this.#codeAt;
    const isOwn = (at: string): boolean => this.#answer(cardIds.folder(at))?.choice === "own";
    for (const at of upward(dir)) {
      if (at === dir) continue;
      if (onMain.has(at)) return true;
      // "No part" and "part of another one" hold for all of a folder, unless this one was a part before.
      if (this.#folder(at)) return isOwn(at) || isOwn(dir) || !this.#isDone(cardIds.folder(at));
      if (starts.has(at) || this.#typed(cardIds.root).some((t) => t.codePaths.some((p) => cleanPath(p) === at))) return true;
    }
    return this.#object(cardIds.root);
  }

  /** What the folder cards read of the whole scan and of main. */
  get #codeAt() {
    if (this.#code) return this.#code;
    const { g } = this;
    const ev = this.#ev;
    const parts = [...ev.parts.values()];
    // What the intake closes starts something all the same. What the ignore list leaves out has its own files, and no more.
    const started = startedIn(parts, startsBelow(parts.filter((p) => g.candidates.get(p.id)?.status !== "ignored")));
    const tops = new Map<string, string[]>();
    for (const f of ev.sources.files) if (!started(f)) push(tops, f.includes("/") ? f.slice(0, f.indexOf("/")) : TOP, f);
    const starts = new Set(parts.map((p) => p.folder));
    const onMain = new Set(g.model.containers.flatMap((c) => (c.parent === g.own.id ? c.codePaths.map(cleanPath) : [])));
    return (this.#code = { tops, starts, onMain, packages: new Set([...ev.packages.keys()].filter((dir) => dir !== TOP && !starts.has(dir))) });
  }

  /** A file that a container of our own system has. */
  #isOurs(file: string): boolean {
    const { own: ours, model } = this.g;
    return ours.id !== null && model.homeOf(file)?.parent === ours.id;
  }

  /** A folder, or the code as a whole, that became nothing on main, while containers there have its files: its card is done, and no draft makes a part of it. */
  #isDone(id: string): boolean {
    const { family, parts } = familyOf(id) ?? {};
    if ((family?.key !== "c2:folder" && family?.key !== "c2:root") || this.#element(id)) return false;
    return parts?.folder === undefined ? this.#ev.sources.files.some((f) => this.#isOurs(f)) : !this.#loose(parts.folder).length;
  }

  /** The containers that have the files and the folders of the scan. */
  get #homes(): ReadonlySet<string> {
    return (this.#withCode ??= new Set([
      ...[...this.#ev.sources.files, ...this.#ev.folders.keys()].flatMap((f) => this.g.model.homeOf(f)?.id ?? []),
      ...this.g.model.containers.flatMap((c) => (this.#isShut(`el:${c.id}`) ? [c.id] : [])),
    ]));
  }

  /** More than one container has code, or can have some: a question can still make one of code that nothing on main has. */
  #severalContainers(): boolean {
    const { g } = this;
    const { tops, packages } = this.#codeAt;
    if (g.own.id === null || this.#parts.some((p) => p.folder !== null && this.#ev.sources.count(cleanPath(p.folder)) > 0 && !this.#element(p.id))) return true;
    if (this.#object(cardIds.root) || [...tops.keys(), ...packages].some((dir) => this.#loose(dir).length > 0 && this.#folder(dir))) return true;
    return [...this.#homes].filter((id) => g.model.byId.get(id)?.parent === g.own.id).length > 1;
  }

  /** The sibling folders of a layers card: those of one container. */
  #layers(parent: string): string[] {
    const all = layerGroups(this.#ev.folders.keys()).get(parent) ?? [];
    return all.filter((f) => all.some((x) => x !== f && this.g.model.homeOf(x) === this.g.model.homeOf(f)));
  }

  #isFile(path: string): boolean {
    return (this.#files ??= new Set(this.#ev.sources.files)).has(path);
  }

  /** What an owner, a description or the files to open first are of: a card, a row somebody typed or a file they ticked, or an element of main. */
  #object(id: string): boolean {
    if (id.startsWith("el:")) return this.#onMain(id.slice(3));
    // "#" can stand in the name of a folder too.
    return this.#row(id) || (familyOf(id) !== null && this.has(id) && !this.#isDone(id));
  }

  /** A row or a tick of an answer (`rowKey`, `fileKey`): in the answer still, and the file in the code, unless main has it. */
  #row(key: string): boolean {
    const [card, row] = [rowCard(key), rowIn(key)];
    const a = card === null ? undefined : this.#answer(card);
    if (card === null || row === null || !a || !this.has(card)) return false;
    const onMain = onMainId(this.g, `card:${key}`) !== undefined;
    if (ticksIn(a.values?.files)?.yes.includes(row)) {
      if (onMain || this.#isShut(key)) return true;
      if (!this.#isFile(row) || !isReadable(row)) return false;
      // While its container is not on main, nothing has the file.
      const [home, at] = [this.g.model.homeOf(row), familyOf(card)?.parts.container];
      return home === null ? at !== undefined && !this.g.model.byId.has(at) : home.id === at;
    }
    // Once main has other code, no draft makes the programs somebody typed for the code as a whole.
    if (card === cardIds.root && !onMain && this.#isDone(card)) return false;
    return this.#typed(card).some((t) => t.key === key);
  }

  /** An element of main, or one that somebody deleted there and that a question can bring back. A component is asked about in its container. */
  #onMain(id: string): boolean {
    const e = this.g.model.byId.get(id);
    return e ? e.kind !== "component" || (e.parent !== null && this.#container(e.parent)) : this.#comesBack(id);
  }

  #comesBack(id: string, level = ""): boolean {
    return [...(this.#cardsOf.get(id) ?? [])].some((key) => key.startsWith(level) && this.#object(key));
  }

  /** A person or a system of main that has to do with our own system. Without that one, the whole level waits. */
  #atOwn(id: string, back: boolean): boolean {
    const { own: ours, model } = this.g;
    if (ours.id === null) return true;
    if (!model.byId.has(id)) return this.#comesBack(id);
    if (model.lines(id, ours.id).length > 0 || (back && model.lines(ours.id, id).length > 0)) return true;
    // The line is gone and the thing is not: what can draw it again is asked still.
    const { file } = this.g.i;
    const calls = (card: string): boolean => {
      const a = file.answers[card]!; // a key of it
      return a.choice === "system" && callerOf(file, model.byId, card, textIn(a, "who"))?.id === id && this.has(card);
    };
    return (
      [...(this.#cardsOf.get(id) ?? [])].some((key) => (rowIn(key) !== null || DRAWS.has(familyOf(key)?.family.key ?? "standing")) && this.#object(key)) ||
      Object.keys(file.answers).some((card) => familyOf(card)?.family.key === "c1:webhook" && calls(card))
    );
  }

  /** The container that a card or a row of C3 is about. */
  #homeOf(id: string): InterviewObject | null {
    const { container, folder, parent } = familyOf(rowCard(id) ?? id)?.parts ?? {};
    return container === undefined ? this.g.model.homeOf(folder ?? parent ?? "") : (this.g.model.byId.get(container) ?? null);
  }

  /** What the plan calls a thing now, in the section it is in. */
  #nameNow(ref: string): string {
    const { g } = this;
    const id = ref.replace(/^card:/, "");
    const e = ref.startsWith("el:") ? g.model.byId.get(id.slice(3)) : undefined;
    const level = id.startsWith("c3:") || e?.kind === "component" ? "c3" : id.startsWith("c2:") || e?.kind === "container" ? "c2" : "c1";
    if (level !== "c3") return this.#names.get(level)?.(ref) ?? ref;
    const home = e ? e.parent : this.#homeOf(id)?.id;
    if (home === undefined || home === null || g.model.byId.get(home)?.parent !== g.own.id) return ref;
    const section = `c3:${home}`;
    let names = this.#names.get(section);
    if (!names) this.#names.set(section, (names = buildSection(section, g, "stored").listedAs));
    return names(ref);
  }

  /** Main has this thing, and the plan has it under another name that no answer changes: what is asked of it is asked under that one. */
  #isAnother(id: string): boolean {
    const { g } = this;
    const ref = id.startsWith("el:") ? id : `card:${id}`;
    const now = this.#nameNow(ref);
    if (now === ref || this.#pieces().has(id)) return false;
    const there = now.startsWith("el:") ? now.slice(3) : (this.#element(now.slice(5))?.id ?? onMainId(g, now));
    if (there === undefined) return false;
    // A card that is not asked now, by an answer or because the intake closes its code, is itself again after it. A row somebody typed with
    // the name of a thing of main is that one, and one that made the thing goes by the thing's own ID for as long as an answer has that:
    // for good once that answer is on main.
    if (now.startsWith("el:")) {
      if (rowIn(id) === null) return this.shown.has(id);
      return own(g.i.file.made, id) !== there || [...this.shown].some(([card, state]) => state === "inModel" && idsNamed(card).includes(there) && this.#answer(card));
    }
    const card = now.slice(5);
    // A row can go out of its answer again, while that one is not on main: then it is whose turn it is.
    const answer = rowCard(card);
    if (answer !== null) return this.shown.get(answer) === "inModel" || this.#isBehind(id, there);
    // Whether a package is asked about, or a kind of user, is said on another card.
    const { key } = familyOf(card)?.family ?? {};
    if (key === "c1:dep" || key === "c1:person") return false;
    // The question what the code as a whole is waits while another part may stay.
    if (card === cardIds.root && this.#parts.some((p) => !isReadyMade(g, p) && !this.#element(p.id))) return false;
    // Of services that run the same code each can be a container of its own, where that is asked.
    const group = this.#ev.shared.find((s) => s.parts.some((p) => p.id === id) && s.parts.some((p) => p.id === card));
    return !group || (!this.#answer(cardIds.shared(group.what)) && group.parts.every((p) => this.#element(p.id)));
  }

  /** Another card has the same element of main before this one (`claimRank`). */
  #isBehind(id: string, element: string): boolean {
    const { g } = this;
    const e = g.model.byId.get(element);
    const key = familyOf(id)?.family.key;
    const cards = key === "c2:part" ? this.#parts.map((p) => [p.id, p.key] as const) : key === "c3:part" ? [...this.#ev.folders.keys()].map((f) => [cardIds.component(f), lastName(f)] as const) : [];
    const name = cards.find(([card]) => card === id)?.[1];
    if (!e || name === undefined) return false;
    const mine = claimRank(g, id, name, e);
    return cards.some(([card, x]) => card !== id && this.#element(card)?.id === element && (claimRank(g, card, x, e) - mine || cmp(card, id)) < 0);
  }

  /** A container of our own system that has code: not one whose code is all in others. */
  #container(id: string): boolean {
    const e = this.g.model.byId.get(id);
    if (e && this.g.own.id !== null && e.parent !== this.g.own.id) return false;
    return e ? this.#homes.has(id) : this.#comesBack(id, "c2:");
  }

  #element(id: string): InterviewObject | null {
    return id.startsWith("el:") ? (this.g.model.byId.get(id.slice(3)) ?? null) : elementFor(this.g, id, "container", "component", "softwareSystem", "person");
  }

  /** The folder that says who owns a thing, as its card has it. null: none. undefined: main does not have it now, so nothing says where its code is. */
  #folderOf(id: string): string | null | undefined {
    const e = this.#element(id);
    if (id.startsWith("el:")) return e ? codeFolder(this.#all, e) : undefined;
    const { family, parts } = familyOf(id) ?? {};
    if (rowIn(id) !== null) return codeFolder(this.#all, e ?? { codePaths: this.#codeOf(id) });
    if (family?.key === "c2:root") return TOP;
    return (family?.key === "c2:part" ? this.#ev.parts.get(id)?.folder : parts?.folder) ?? null;
  }

  /** Where the files of a part of a container lie. null: main does not have it now, so nothing says where. */
  #pathsOf(id: string): string[] | null {
    const e = this.#element(id);
    if (id.startsWith("el:") && !e) return null;
    const pieces = [...this.#pieces()].flatMap(([part, which]) => ((which === `card:${id}` || (e && which === `el:${e.id}`)) && this.has(part) ? this.#codeOf(part) : []));
    return withPieces(e?.codePaths ?? this.#codeOf(id), pieces);
  }

  /** The folders, or the file, that a card or a row of C3, or a row of C2, says are its code. */
  #codeOf(id: string): string[] {
    const [card, row] = [rowCard(id), rowIn(id)];
    if (card !== null && row !== null) return this.#isFile(row) ? [row] : this.#typed(card).flatMap((t) => (t.key === id ? t.codePaths.map(cleanPath) : []));
    const { family, parts } = familyOf(id) ?? {};
    if (family?.key === "c3:layers") return this.#layers(parts!.parent!); // the ID of this family has a parent
    return parts?.folder === undefined ? [] : [parts.folder];
  }

  /** What the rows of an answer name. */
  #typed(card: string): readonly TypedThing[] {
    const a = this.#answer(card);
    if (!a) return [];
    // One that is asked again keeps its rows, whichever choice they were given with.
    const choices = a.choice === REJECTED_IN_REVIEW ? ((standingOf(card) ?? familyOf(card)?.family)?.choices ?? []).map((c) => c.key) : [a.choice];
    return choices.flatMap((choice) => typedThings(card, { ...a, choice }));
  }

  /**
   * What a person said is a piece of another part, or the same as another, with that one as the answer has it (`card:` or `el:`). It is
   * one until another answer; once main has it the card takes none, and it is what it is there.
   */
  #pieces(): ReadonlyMap<string, string> {
    if (this.#into) return this.#into;
    const into = new Map<string, string>();
    const put = (id: string, which: string): void => void (which && !this.#element(id) && into.set(id, which));
    for (const [id, a] of Object.entries(this.g.i.file.answers)) if (["same", "part", REJECTED_IN_REVIEW].includes(a.choice)) put(id, textIn(a, "which"));
    for (const s of this.#ev.shared) {
      const a = this.#answer(cardIds.shared(s.what));
      const keep = textIn(a, "keep");
      // Only one of them can stay, and an answer from before another one was there can name one that is not.
      if (s.parts.some((p) => `card:${p.id}` === keep)) for (const p of s.parts) if (`card:${p.id}` !== keep) put(p.id, keep);
    }
    return (this.#into = into);
  }

  // ---- lines

  /** Both ends are there, and the code or a compose file still has a line between them. */
  #line(level: Level, id: string, from: string, to: string): boolean {
    let away = false;
    let unknown = false;
    for (const end of [from, to]) {
      const el = end.startsWith("el:") ? end.slice(3) : null;
      if (el !== null) away ||= !this.g.model.byId.has(el);
      const system = end.startsWith("system:");
      const there = el !== null ? this.#onMain(el) : system ? this.has(cardIds.system(end.slice(7))) : this.#object(`${level}:${end}`) || (level === "c3" && this.#isFile(end));
      if (!there || (!system && this.#isAnother(el !== null ? end : `${level}:${end}`))) return false;
      unknown ||= !system && (this.#isShut(el !== null ? end : `${level}:${end}`) || (level === "c3" && this.#unseen(end)));
    }
    // While an end is not on main, nothing says which code is its own. Of code that the scan did not read, nothing says what it imports.
    return away || unknown || (this.#lines[level] ??= level === "c2" ? this.#partLines() : this.#componentLines()).has(id);
  }

  /**
   * These, and everything each of them can go by, as an end of a line has it: the element it became, what else stands for that one, and
   * what a person said it is a piece of; a folder that no file starts brings that one no line. A name that the plan has given up for
   * another one is out before (`isAnother`).
   */
  #ends(of: Iterable<string>, level: Level): string[] {
    const all = new Set(of);
    for (const id of all) {
      const el = id.startsWith("el:") ? id.slice(3) : (elementFor(this.g, id, KIND[level])?.id ?? null);
      if (el !== null) for (const x of [`el:${el}`, ...(this.#cardsOf.get(el) ?? [])]) all.add(x);
      const which = this.#pieces().get(id);
      if (which !== undefined && familyOf(id)?.family.key !== "c2:folder") all.add(which.replace(/^card:/, ""));
    }
    // The end of a line has a file somebody ticked as its path.
    return [...all].map((id) => {
      const row = rowIn(id);
      return id.startsWith("el:") ? id : row !== null && this.#isFile(row) ? row : id.slice(3);
    });
  }

  /**
   * Whose a path can be: what has the code right there, else in the nearest folder above it. Beyond something that is there only by an
   * answer the next one counts too, as another answer takes that away; what main has stays. `alone`: where two of main have one folder,
   * nothing tells whose it is.
   */
  #ownersOf(at: ReadonlyMap<string, Owners>, rel: string, alone = false): Set<string> {
    const out = new Set<string>();
    for (const p of upward(rel)) {
      const here = at.get(p);
      if (!here || (alone && here.stays.size > 1)) {
        if (here) break;
        continue;
      }
      for (const id of here.ids) out.add(id);
      if (here.stays.size) break;
    }
    return out;
  }

  /** The lines the scan shows between two parts and from a part to a system, under each name their ends can have. */
  #partLines(): ReadonlySet<string> {
    const { g } = this;
    const ev = this.#ev;
    const at = new Map<string, Owners>();
    const put = (path: string, id: string, stays = false): void => {
      const there = at.get(path) ?? { ids: new Set(), stays: new Set() };
      at.set(path, there);
      there.ids.add(id);
      if (stays) there.stays.add(id);
    };
    for (const c of g.model.containers) if (c.parent === g.own.id) for (const p of c.codePaths) put(cleanPath(p), `el:${c.id}`, true);
    for (const p of ev.parts.values())
      if (p.folder !== null) for (const path of [p.folder, ...(p.folder === TOP ? p.facts.map((f) => f.path) : [])]) put(cleanPath(path), p.id, p.devOnly || this.#element(p.id) !== null);
    for (const card of Object.keys(g.i.file.answers)) {
      if (!card.startsWith("c2:")) continue;
      for (const t of this.#typed(card)) if (!this.#element(t.key)) for (const p of t.codePaths) put(cleanPath(p), t.key);
      const folder = familyOf(card)?.family.key === "c2:folder" ? familyOf(card)!.parts.folder! : card === cardIds.root ? TOP : null;
      if (folder === null || this.#element(card)) continue;
      // At the top it has the files there, not what lies below.
      if (folder === TOP && card !== cardIds.root) for (const f of ev.sources.files) if (!f.includes("/")) put(f, card);
      if (folder !== TOP || card === cardIds.root) put(folder, card);
    }
    const setting = settingsIn(ev);
    const known = new Map<string, string[]>();
    const called = (service: string): string[] => this.#ends([cardIds.part(partKey(service))], "c2");
    const ends = (f: { path: string; line?: number }): string[] => {
      // In a compose file a setting belongs to the service it stands under.
      const { service } = setting(f) ?? {};
      const key = service === undefined ? f.path : `\u0000${service}`;
      let there = known.get(key);
      if (!there) known.set(key, (there = service === undefined ? this.#ends(this.#ownersOf(at, f.path), "c2") : called(service)));
      return there;
    };

    const out = new Set<string>();
    for (const l of ev.more.composeLinks) for (const a of called(l.from)) for (const b of called(l.to)) out.add(cardIds.partLine(a, b));
    // Services that are one system on main have one line, under the name of any of them.
    const systems = new Map<string, Set<string>>();
    const elementOf = (system: string): string => elementFor(g, cardIds.system(system), "softwareSystem")?.id ?? `system:${system}`;
    for (const system of ev.systems.keys()) add(systems, elementOf(system), system);
    for (const [system, facts] of ev.systems) for (const a of new Set(facts.flatMap(ends))) for (const b of systems.get(elementOf(system))!) out.add(cardIds.partLine(a, `system:${b}`));
    return out;
  }

  /** The lines the imports show between two parts of one container, under each name their ends can have. */
  #componentLines(): ReadonlySet<string> {
    const { g } = this;
    const ev = this.#ev;
    const { homeOf } = g.model;
    const at = new Map<string, Owners>();
    const put = (path: string, id: string, stays = false): void => {
      const there = at.get(path) ?? { ids: new Set(), stays: new Set() };
      at.set(path, there);
      there.ids.add(id);
      if (stays) there.stays.add(id);
    };
    /** What a card or a row says of a folder with a card of its own. */
    const covers = new Map<string, Set<string>>();
    for (const e of g.model.byId.values()) if (e.kind === "component") for (const p of e.codePaths) put(cleanPath(p), `el:${e.id}`, true);
    for (const f of ev.folders.keys()) if (!this.#element(cardIds.component(f))) put(f, cardIds.component(f));
    for (const card of Object.keys(g.i.file.answers)) {
      if (!card.startsWith("c3:")) continue;
      const layers = familyOf(card)?.family.key === "c3:layers" ? this.#layers(familyOf(card)!.parts.parent!) : [];
      for (const f of layers) add(covers, f, card);
      if (!this.#element(card)) for (const f of layers) put(f, card);
      for (const t of this.#typed(card))
        for (const p of t.codePaths.map(cleanPath)) {
          if (!this.#element(t.key)) put(p, t.key);
          for (const f of ev.folders.keys()) if (f === p || f.startsWith(`${p}/`)) add(covers, f, t.key);
        }
      for (const f of ticksIn(this.#answer(card)?.values?.files)?.yes ?? []) if (!this.#element(`${card}#${f}`)) put(f, `${card}#${f}`);
    }
    const known = new Map<string, string[]>();
    const ends = (rel: string): string[] => {
      let there = known.get(rel);
      // A component folder is itself, whatever lies above it. A file in none is of what has the folder it lies in.
      if (!there) known.set(rel, (there = this.#ends(ev.folders.has(rel) ? [cardIds.component(rel), ...(covers.get(rel) ?? [])] : this.#ownersOf(at, rel, true), "c3")));
      return there;
    };
    const out = new Set<string>();
    for (const [from, to] of [...g.i.evidence.imports, ...ev.more.fileImports])
      if (homeOf(from) === homeOf(to)) for (const a of ends(from)) for (const b of ends(to)) out.add(cardIds.componentLine(a, b));
    return out;
  }
}
