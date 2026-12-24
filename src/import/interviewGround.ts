/**
 * What the interview knows before it asks anything (COD-17): the scan's facts by what they are about, the source files by folder,
 * the parts and their folders, and the main model by what the questions look up. Every index is made in one pass, because the plan
 * is made again on each look at the page and each save. Pure: no file is read. The cards are in interviewCards.ts.
 */

import { thingWords } from "../shared/interviewWords.js";
import { sha1 } from "../core/codeFiles.js";
import { isTestFile } from "../core/codeReader.js";
import { languageName, languageOf } from "../core/fileTypes.js";
import { slugify } from "../core/modelEdits.js";
import { trimEndSlashes } from "../core/util.js";
import type { AnalysisCandidate, ComposePart, EvidenceAdditions, ImportLineExample, InterviewOffer, KnownService, ReadmeText, ScanPackage } from "../shared/types.js";
import type { ModelObject } from "./analysis.js";
import type { CardProposal, EndRef, InterviewInputs, InterviewModel, InterviewObject, InterviewRel, OwnSystem } from "./interview.js";
import { cardIds, familyOf, NAME_CHARS, nameSlug, readBmoId, readsBack, rowIn, type FamilyKey } from "./interviewFamilies.js";
import { INFRA_CATEGORIES, matchService, serviceNamed, storeType } from "./knownServices.js";
import { isFactOpen, openPaths } from "./openOnly.js";
import { ownersOf, type OwnerMatch } from "./ownerRules.js";
import { additionsOf, type Evidence, type Fact } from "./scan.js";

export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

// ---------------------------------------------------------------- folders

/** The code folder itself, as the evidence and the code paths write it. */
export const TOP = ".";
export const dirOf = (rel: string): string => {
  const i = rel.lastIndexOf("/");
  return i < 0 ? TOP : rel.slice(0, i);
};
export const lastName = (rel: string): string => rel.slice(rel.lastIndexOf("/") + 1);
/** `rel`, then each folder above it, the code folder last. */
export function* upward(rel: string): Generator<string> {
  for (let at = rel; at !== TOP; at = dirOf(at)) yield at;
  yield TOP;
}

/** A code path as a folder of the scan is written. */
export const cleanPath = (p: string): string => (p === TOP ? p : trimEndSlashes(p));

/**
 * Who has the longest code path above a path: all that tie, in the order given. The rule of `containerOf` (analysis.ts), for many
 * paths: each asks only the folders above it, not every element.
 */
export function pathIndex<T>(all: readonly T[], pathsOf: (t: T) => readonly string[]): (rel: string) => readonly T[] {
  const at = new Map<string, T[]>();
  for (const t of all)
    for (const p of pathsOf(t)) {
      const clean = cleanPath(p);
      const there = at.get(clean);
      if (!clean || there?.[there.length - 1] === t) continue;
      if (there) there.push(t);
      else at.set(clean, [t]);
    }
  return (rel) => {
    for (const p of upward(rel)) {
      const found = at.get(p);
      if (found) return found;
    }
    return [];
  };
}

/** A file a reader may open first: `__init__.py` mostly says only that its folder is a package. */
export const isReadable = (file: string): boolean => lastName(file) !== "__init__.py";

/**
 * What the component of each of these files is called: the file's name without its ending, with its folder or its path behind it
 * when that is needed to tell two apart. A component of main that has this very file is the same thing, so the name may stay.
 */
export function fileTitles(files: readonly string[], container: Pick<InterviewObject, "codePaths"> | undefined, components: readonly InterviewObject[]): Map<string, string> {
  const stem = (f: string): string => {
    const base = lastName(f);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(0, dot) : base;
  };
  const below = (f: string): string => {
    const [root] = (container?.codePaths ?? [])
      .map(cleanPath)
      .filter((r) => r !== TOP && f.startsWith(`${r}/`))
      .sort((a, b) => b.length - a.length);
    return root === undefined ? f : f.slice(root.length + 1);
  };
  const forms: ((f: string) => string)[] = [stem, (f) => (dirOf(f) === TOP ? stem(f) : `${stem(f)} (${lastName(dirOf(f))})`), (f) => `${stem(f)} (${below(f)})`];
  const counts = forms.map((form) => {
    const n = new Map<string, number>();
    for (const f of files) n.set(nameSlug(form(f)), (n.get(nameSlug(form(f))) ?? 0) + 1);
    return n;
  });
  const onMain = new Map<string, InterviewObject>();
  for (const c of components) if (!onMain.has(nameSlug(c.name))) onMain.set(nameSlug(c.name), c);
  const free = (f: string, name: string): boolean => onMain.get(nameSlug(name))?.codePaths.includes(f) ?? true;
  return new Map(
    files.map((f) => {
      const name = forms.find((form, n) => counts[n]!.get(nameSlug(form(f))) === 1 && free(f, form(f))) ?? forms[2]!;
      return [f, name(f).slice(0, NAME_CHARS)];
    }),
  );
}

/** The source files, tests aside, and what lies in each folder. */
export interface Sources {
  /** By path. */
  files: readonly string[];
  /** How many lie in a folder or below it. */
  count(folder: string): number;
  /** As `count`, without the files that only mark a package (`__init__.py`): what a reader may open first. For a file: 1. */
  readable(path: string): number;
  /** How many lie right in a folder. In one that holds only tests, the tests. */
  direct(folder: string): number;
  /** The commonest language in a folder or below it, as shown; "" when dp knows none. */
  language(folder: string): string;
}

function sourcesOf(facts: readonly Fact[]): Sources {
  interface Folder {
    count: number;
    readable: number;
    direct: number;
    tests: number;
    languages: Map<string, number>;
  }
  const folders = new Map<string, Folder>();
  const files: string[] = [];
  const single = new Set<string>();
  for (const f of facts) {
    if (f.level !== "c4") continue;
    const test = isTestFile(f.path);
    const language = languageOf(f.path);
    const readable = !test && isReadable(f.path);
    if (!test) files.push(f.path);
    if (readable) single.add(f.path);
    let right = true;
    for (const dir of upward(dirOf(f.path))) {
      let at = folders.get(dir);
      if (!at) folders.set(dir, (at = { count: 0, readable: 0, direct: 0, tests: 0, languages: new Map() }));
      if (!test) at.count++;
      if (readable) at.readable++;
      if (right && test) at.tests++;
      else if (right) at.direct++;
      if (language) at.languages.set(language, (at.languages.get(language) ?? 0) + 1);
      right = false;
    }
  }
  return {
    files: files.sort(cmp),
    count: (folder) => folders.get(folder)?.count ?? 0,
    readable: (at) => folders.get(at)?.readable ?? (single.has(at) ? 1 : 0),
    direct: (folder) => folders.get(folder)?.direct || (folders.get(folder)?.tests ?? 0),
    language: (folder) => {
      const [first] = [...(folders.get(folder)?.languages ?? [])].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
      return first ? languageName(first[0]) : "";
    },
  };
}

// ---------------------------------------------------------------- the evidence

/** What the scan found that may be a container: the facts of one C2 candidate. */
export interface ScannedPart {
  /** The candidate's and the card's ID, `c2:<key>`. */
  id: string;
  key: string;
  facts: Fact[];
  /** Where its code is: the folder of its Dockerfile, package, script or serverless file, else the one its compose service is built from. null: a ready-made image or a k8s workload. */
  folder: string | null;
  /** What its compose service runs, else its Kubernetes workload. */
  image: string | null;
  /** It is a service of a compose file that is not only for a developer's machine. */
  service: boolean;
  /** Every fact is a compose service that looks like a local test tool. */
  devOnly: boolean;
  /** Only a Dockerfile or a package says that it is there, and neither says that it runs on its own. */
  weak: boolean;
}

/** Compose services and Kubernetes workloads with the same code (`c2:shared`). */
export interface SharedCode {
  /** The folder, or `image:<image>`. */
  what: string;
  /** The parts, sorted by ID; the ones that build the image the others run come first, as they have the code. */
  parts: ScannedPart[];
}

export interface EvidenceIndex {
  more: EvidenceAdditions;
  sources: Sources;
  /** C1 facts by the known product, the host, the variable or the route they name. */
  systems: ReadonlyMap<string, Fact[]>;
  hosts: ReadonlyMap<string, Fact[]>;
  variables: ReadonlyMap<string, Fact[]>;
  webhooks: ReadonlyMap<string, Fact[]>;
  /** By ID. */
  parts: ReadonlyMap<string, ScannedPart>;
  shared: readonly SharedCode[];
  /** The component folders, by path. */
  folders: ReadonlyMap<string, Fact>;
  /** Where the first import from one component folder to another stands and what it says there, by `<from>\u0000<to>`. */
  examples: ReadonlyMap<string, { path: string; line: number; spec?: string }>;
  readmes: ReadonlyMap<string, ReadmeText>;
  packages: ReadonlyMap<string, ScanPackage[]>;
}

/** The C2 key of a name, as `analyse` makes it. */
export const partKey = (name: string): string => (name === TOP ? "root" : slugify(name));

const STARTED_BY = ["dockerfile", "package-entry", "python-script", "serverless-function"];
const WEAK = new Set(["dockerfile", "package-entry"]);

export function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The parts of each folder, but those of a test tool: first what runs there, then its Dockerfile, then its package. */
export function partsByFolder(parts: Iterable<ScannedPart>): ReadonlyMap<string, readonly ScannedPart[]> {
  const at = new Map<string, ScannedPart[]>();
  for (const p of parts) if (p.folder !== null && !p.devOnly) push(at, p.folder, p);
  const rank = (p: ScannedPart): number => (p.weak ? (p.facts.some((f) => f.kind === "dockerfile") ? 1 : 2) : 0);
  for (const list of at.values()) list.sort((a, b) => rank(a) - rank(b) || cmp(a.id, b.id));
  return at;
}

/** The Dockerfile a build takes when nothing names another one. */
const isUsual = (f: Fact): boolean => f.kind === "dockerfile" && lastName(f.path) === "Dockerfile";

/**
 * Whether all that says there is a part `p` says it of `first`, a part with the same folder: the package of the folder a part is
 * built from is that part, and so is the Dockerfile a compose file builds from when it names none. Any other Dockerfile there may
 * well start another one.
 */
export const isTraceOf = (p: ScannedPart, first: ScannedPart): boolean => p.facts.every((f) => f.kind === "package-entry" || (first.service && isUsual(f)));

/**
 * The parts that the answer to another one settles, each with that one. A person said "no" to what is built from a folder, and the
 * same folder has a second trace of it: whether that is a part has only the answer they gave. Not where the folder has a part that
 * may stay, not where the "no" was about a service with another name than the folder (a job that only uses its image says nothing
 * of what else runs there), and not where they said something of the second one itself, but for "the same as the first".
 * `joined`: parts that are out because they are one with another part (`c2:shared`).
 */
export function settledTraces(parts: Iterable<ScannedPart>, { answers }: Pick<InterviewInputs["file"], "answers">, joined: (id: string) => boolean): ReadonlyMap<string, ScannedPart> {
  const out = new Map<string, ScannedPart>();
  const saidNo = (p: ScannedPart): boolean => ["no", "library"].includes(own(answers, p.id)?.choice ?? "");
  for (const [folder, list] of partsByFolder(parts))
    for (const [n, p] of list.entries()) {
      const ahead = list.slice(0, n).filter((x) => !out.has(x.id) && !joined(x.id));
      const first = ahead[0];
      if (!first || !p.weak || !ahead.every(saidNo) || !(first.service || first.facts.some(isUsual)) || !isTraceOf(p, first)) continue;
      if (first.service && first.key !== partKey(lastName(folder)) && first.key !== p.key) continue;
      const said = own(answers, p.id);
      if (!said || (said.choice === "same" && said.values?.which === serviceRef(first))) out.set(p.id, first);
    }
  return out;
}

/**
 * The parts that run the same code: compose services built from one folder, and parts that run one image that is not a database
 * or a queue (two of those are two databases, from one ready-made image). A part is in one group: that of the image when it has
 * all of the folder's parts and more, else that of the folder.
 */
function sharedCode(parts: Iterable<ScannedPart>, runs: ReadonlyMap<string, string>): SharedCode[] {
  const [folders, images] = [new Map<string, ScannedPart[]>(), new Map<string, ScannedPart[]>()];
  for (const p of parts) {
    if (p.service && p.folder !== null) push(folders, p.folder, p);
    const image = runs.get(p.id) ?? (p.service ? p.image : null);
    if (image && !p.facts.some((f) => f.kind === "datastore" || f.kind === "queue") && !isInfra(matchService("image", image))) push(images, image, p);
  }
  const groups: SharedCode[] = [...folders].flatMap(([what, list]) => (list.length > 1 ? [{ what, parts: list }] : []));
  for (const [image, all] of [...images].sort((a, b) => cmp(a[0], b[0]))) {
    // An image stands here without its tag, so services built from several folders can have one name for theirs: then they share nothing.
    const builds = all.filter((p) => p.folder !== null && !runs.has(p.id));
    const others = all.filter((p) => !builds.includes(p));
    const list = new Set(builds.map((p) => p.folder)).size === 1 ? [...builds, ...others] : others;
    const wider = groups.filter((g) => g.parts.length < list.length && g.parts.every((p) => list.includes(p)));
    for (const g of wider) groups.splice(groups.indexOf(g), 1);
    const free = list.filter((p) => !groups.some((g) => g.parts.includes(p)));
    // The parts with the code first: dp offers the first as the one to keep.
    if (free.length > 1) groups.push({ what: `image:${image}`, parts: [...free.filter((p) => p.folder !== null), ...free.filter((p) => p.folder === null)] });
  }
  return groups.sort((a, b) => cmp(a.what, b.what));
}

const byPlace = (a: Pick<Fact, "path" | "line">, b: Pick<Fact, "path" | "line">): number => cmp(a.path, b.path) || (a.line ?? 0) - (b.line ?? 0);

export function evidenceIndex(ev: Evidence): EvidenceIndex {
  const more = additionsOf(ev);
  const [systems, hosts, variables, webhooks, c2] = [new Map<string, Fact[]>(), new Map<string, Fact[]>(), new Map<string, Fact[]>(), new Map<string, Fact[]>(), new Map<string, Fact[]>()];
  const folders = new Map<string, Fact>();
  // What no card can be about (`readsBack`) is left out here.
  const add = (map: Map<string, Fact[]>, name: string, f: Fact, card: string, key: FamilyKey): void => {
    if (map.has(name) || readsBack(card, key)) push(map, name, f);
  };
  for (const f of ev.facts) {
    if (f.level === "c2") push(c2, `c2:${partKey(f.name)}`, f);
    else if (f.level === "c3") {
      if (readsBack(cardIds.component(f.path), "c3:part")) folders.set(f.path, f);
    } else if (f.level !== "c1") continue;
    else if (f.system && (f.kind === "service-dependency" || f.kind === "service-host")) add(systems, f.system, f, cardIds.system(f.system), "c1:system");
    else if (f.kind === "external-host") add(hosts, f.name, f, cardIds.host(f.name), "c1:host");
    else if (f.kind === "env-var") add(variables, f.name, f, cardIds.variable(f.name), "c1:var");
    else if (f.kind === "webhook-route") add(webhooks, f.name, f, cardIds.webhook(f.name), "c1:webhook");
  }
  for (const map of [systems, hosts, variables, webhooks, c2]) for (const list of map.values()) list.sort((a, b) => byPlace(a, b) || cmp(a.id, b.id));

  const services = new Map<string, ComposePart>(more.composeParts.map((p) => [`${p.path}\u0000${p.name}`, p]));
  const workloads = new Map(more.workloads.flatMap((w) => (w.image ? [[`${w.path}\u0000${w.name}`, w.image] as const] : [])));
  /** The image of a part's Kubernetes workload, by its ID. */
  const runs = new Map<string, string>();
  const parts = new Map<string, ScannedPart>();
  for (const [id, facts] of [...c2].sort((a, b) => cmp(a[0], b[0]))) {
    const composed = facts.map((f) => services.get(`${f.path}\u0000${f.name}`));
    const real = composed.filter((p) => p && !p.devOnly) as ComposePart[];
    const named = [...real, ...(composed.filter(Boolean) as ComposePart[])];
    const started = STARTED_BY.flatMap((kind) => facts.find((f) => f.kind === kind) ?? [])[0];
    const run = facts.flatMap((f) => (f.kind === "k8s-workload" ? (workloads.get(`${f.path}\u0000${f.name}`) ?? []) : []))[0];
    if (run !== undefined) runs.set(id, run);
    parts.set(id, {
      id,
      key: id.slice(3),
      facts,
      folder: started ? dirOf(started.path) : (named.find((p) => p.folder !== undefined)?.folder ?? null),
      image: named.find((p) => p.image)?.image ?? run ?? null,
      service: real.length > 0,
      devOnly: composed.every((p) => p?.devOnly !== undefined),
      weak: facts.every((f) => WEAK.has(f.kind)),
    });
  }

  const readmes = new Map<string, ReadmeText>();
  for (const r of more.readmes) if (!readmes.has(dirOf(r.path))) readmes.set(dirOf(r.path), r);
  const packages = new Map<string, ScanPackage[]>();
  for (const p of more.packages) push(packages, dirOf(p.path), p);
  return {
    more,
    sources: sourcesOf(ev.facts),
    systems,
    hosts,
    variables,
    webhooks,
    parts,
    shared: sharedCode(parts.values(), runs),
    folders,
    examples: new Map(more.importExamples.map(([from, to, file, line, spec]) => [`${from}\u0000${to}`, { path: file, line, ...(spec && { spec }) }])),
    readmes,
    packages,
  };
}

// ---------------------------------------------------------------- the main model

export interface ModelIndex {
  byId: ReadonlyMap<string, InterviewObject>;
  /** Both sorted by ID. */
  containers: readonly InterviewObject[];
  people: readonly InterviewObject[];
  /** The elements right inside one, sorted by ID. */
  inside(id: string): readonly InterviewObject[];
  lines(from: string, to: string): readonly InterviewRel[];
  /** The container a file or folder belongs to (`containerOf`). */
  homeOf(rel: string): InterviewObject | null;
}

export function modelIndex(model: InterviewModel): ModelIndex {
  const sorted = [...model.elements].sort((a, b) => cmp(a.id, b.id));
  const children = new Map<string, InterviewObject[]>();
  for (const e of sorted) if (e.parent !== null) push(children, e.parent, e);
  const lines = new Map<string, InterviewRel[]>();
  for (const r of model.relationships) push(lines, `${r.source}\u0000${r.target}`, r);
  const containers = sorted.filter((e) => e.kind === "container");
  const home = pathIndex(containers, (c) => c.codePaths);
  return {
    byId: new Map(model.elements.map((e) => [e.id, e])),
    containers,
    people: sorted.filter((e) => e.kind === "person"),
    inside: (id) => children.get(id) ?? [],
    lines: (from, to) => lines.get(`${from}\u0000${to}`) ?? [],
    homeOf: (rel) => home(rel)[0] ?? null,
  };
}

/**
 * The name of a picked thing that is gone: the one it has on main or in the scan, where it only left the list, else as well as its
 * ID tells it.
 */
export function goneName(ref: string, { i, candidates }: Pick<Ground, "i" | "candidates">): string {
  const there = ref.startsWith("el:") ? i.model.elements.find((e) => e.id === ref.slice(3)) : undefined;
  if (there) return there.name;
  const id = ref.replace(/^card:/, "");
  const card = familyOf(id);
  // The ID of a part has its name as a slug, which stands nowhere on the page.
  const scanned = card?.family.key === "c2:part" ? candidates.get(id)?.name : undefined;
  if (scanned !== undefined) return scanned === TOP ? i.rootName : scanned;
  const parts = card?.parts ?? {};
  const name = rowIn(id) ?? parts.system ?? parts.host ?? parts.variable ?? parts.folder ?? parts.key ?? parts.name ?? parts.slug;
  if (name !== undefined && name !== TOP) return name;
  return card ? thingWords(id) : id.replace(/^el:/, "");
}

/** An element has this name, or an ID made of it. */
export const isNamed = (e: Pick<ModelObject, "id" | "name">, name: string): boolean => {
  const s = nameSlug(name);
  return slugify(e.id) === s || nameSlug(e.name) === s;
};

// ---------------------------------------------------------------- everything together

export interface Ground {
  i: InterviewInputs;
  own: OwnSystem;
  ev: EvidenceIndex;
  model: ModelIndex;
  candidates: ReadonlyMap<string, AnalysisCandidate>;
  /** The product of a part: of a database or a queue as the scan told it, else of its ready-made image. */
  product(p: ScannedPart): KnownService | null;
  service(system: string): KnownService | null;
  /** `storeType` with the services the project added. */
  storeType(technologies: readonly string[]): string | undefined;
  owner(folder: string): OwnerMatch | null;
  /** By the container of the main model they belong to. */
  inside: ReadonlyMap<string, Inside>;
  /** Elements of main that stored answers are about by their own ID (`el:shop~about`). They keep it, whatever made them. */
  byOwnId: ReadonlySet<string>;
  /** The cards of what BMO found that have an answer, by section, sorted. */
  bmoAnswered: ReadonlyMap<string, readonly string[]>;
  /** Of the paths an answer of BMO's names, the ones the intake leaves open now (`openPaths`). */
  open: ReturnType<typeof openPaths>;
  /** A fact of the scan by its ID, "closed" when the intake closes its path, null when no scan has it. */
  fact(id: string): Fact | "closed" | null;
}

/** What lies in one container of the main model. */
export interface Inside {
  /** The component folders, by path. */
  folders: string[];
  /** The source files, tests aside, by path. */
  files: string[];
  imports: [from: string, to: string, count: number][];
  /** `EvidenceAdditions.fileImports`: those of the files in no component folder. */
  fileImports: ImportLineExample[];
}

function insideOf(ev: EvidenceIndex, imports: Evidence["imports"], model: ModelIndex): Map<string, Inside> {
  const out = new Map<string, Inside>();
  const of = (rel: string): Inside | null => {
    const id = model.homeOf(rel)?.id;
    if (id === undefined) return null;
    let there = out.get(id);
    if (!there) out.set(id, (there = { folders: [], files: [], imports: [], fileImports: [] }));
    return there;
  };
  for (const f of [...ev.folders.keys()].sort(cmp)) of(f)?.folders.push(f);
  for (const f of ev.sources.files) of(f)?.files.push(f);
  for (const edge of imports) {
    const from = of(edge[0]);
    if (from && from === of(edge[1])) from.imports.push(edge);
  }
  for (const edge of ev.more.fileImports) {
    const from = of(edge[0]);
    if (from && from === of(edge[1])) from.fileImports.push(edge);
  }
  return out;
}

/** The elements of main that the ID of a card names by their own ID. */
export const idsNamed = (card: string): string[] => [...card.matchAll(/(?:^|[:>])el:([^>~]+)/g)].map((m) => m[1]!);

/** By section, the cards of what BMO found that somebody answered. */
function bmoAnswered(file: InterviewInputs["file"]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const id of Object.keys(file.answers)) {
    const bmo = id.startsWith("bmo:") ? readBmoId(id) : null;
    if (bmo && bmo.kind !== "check") push(out, bmo.section, id);
  }
  for (const ids of out.values()) ids.sort(cmp);
  return out;
}

/** Remembers what a look-up gave: a card is made up to three times for one plan. */
function remember<T>(make: (key: string) => T): (key: string) => T {
  const known = new Map<string, { value: T }>();
  return (key) => {
    let there = known.get(key);
    if (!there) known.set(key, (there = { value: make(key) }));
    return there.value;
  };
}

export function groundOf(i: InterviewInputs, own: OwnSystem): Ground {
  const ev = evidenceIndex(i.open);
  const service = remember((system) => serviceNamed(system, i.intake.services));
  const model = modelIndex(i.model);
  const ofImage = remember((image) => matchService("image", image, i.intake.services));
  const factsOf = remember((of) => new Map((of === "open" ? i.open : i.evidence).facts.map((f) => [f.id, f] as const)));
  const rule = remember(() => openPaths(i.intake, i.ignore));
  return {
    i,
    own,
    ev,
    model,
    candidates: new Map(i.analysis.levels.flatMap((l) => l.items.map((c) => [c.id, c] as const))),
    product: (p) => {
      const system = p.facts.find((f) => f.system)?.system;
      return system ? service(system) : p.image ? ofImage(p.image) : null;
    },
    service,
    storeType: (technologies) => storeType(technologies, i.intake.services),
    inside: insideOf(ev, i.open.imports, model),
    owner: remember((folder) => (ev.more.ownerRules.length ? ownersOf(ev.more.ownerRules, folder) : null)),
    byOwnId: new Set(Object.keys(i.file.answers).flatMap(idsNamed)),
    bmoAnswered: bmoAnswered(i.file),
    open: { file: (rel) => rule("").file(rel), folder: (rel) => rule("").folder(rel) },
    fact: (id) => {
      const f = factsOf("open").get(id);
      return f && isFactOpen(rule(""), f) ? f : factsOf("all").has(id) ? "closed" : null;
    },
  };
}

export const isInfra = (s: Pick<KnownService, "category"> | null): boolean => s !== null && INFRA_CATEGORIES.has(s.category);

/** What a folder says of itself: the descriptions of its packages, then the first lines of its README. */
export function offersOf(ev: EvidenceIndex, folder: string | null): InterviewOffer[] {
  if (folder === null) return [];
  const readme = ev.readmes.get(folder);
  const said = (ev.packages.get(folder) ?? []).flatMap((p) => (p.description ? [{ text: p.description, path: p.path }] : []));
  return [...said, ...(readme ? [{ text: readme.text, path: readme.path, line: readme.line }] : [])].slice(0, 5);
}

// ---------------------------------------------------------------- the fingerprint

/**
 * What an answer to a card would write, as 12 hex digits (`InterviewCard.of`). `evidence` is left out: a line that moved is no
 * change of the proposal. `intake`: what intake.json holds now, for the cards of step 1.
 */
export function fingerprint(proposal: CardProposal | null, prefills: Readonly<Record<string, unknown>>, items?: readonly string[], intake?: readonly string[]): string {
  const seen = proposal && { ...proposal, evidence: undefined };
  return sha1(JSON.stringify([seen, prefills, items ?? null, ...(intake ? [intake] : [])])).slice(0, 12);
}

/** The option of a service on a `c2:shared` card. */
export const serviceRef = (p: Pick<ScannedPart, "id">): EndRef => `card:${p.id}`;

/** The mark of a `c2:shared` card. It is made of the services alone, so `outcomesOf` can tell a list that changed before there is a plan. */
export const sharedMark = (g: SharedCode): string =>
  fingerprint(
    null,
    { "one.keep": serviceRef(g.parts[0]!) },
    g.parts.map((p) => p.id),
  );
