/**
 * The home page summary (HUB-03): a card per project, what needs a look, what is being watched,
 * the latest decisions, and (in a hub) how the shared catalog is used. Read-only; computed from
 * each project's main model, cached by its revision, its drafts, the files of its code import and its contract files.
 *
 * A person whose role in a project has a "Cannot see" list gets that project's card, and every line about it, of what they see there
 * (Wave 19, SEC-04), cached for that rule.
 */

import { versionRefs, type RefSources } from "./attachmentRefs.js";
import { AttachmentStore, attachmentsPath } from "./attachments.js";
import { checklistPath, ChecklistStore, wrongAssumptionIds } from "./checklist.js";
import { decisionSummary } from "./decisions.js";
import { indexOrNull } from "./designReview.js";
import { diagram as staticDiagram, drawnFrom, type DrawnFrom } from "./diagrams.js";
import { diskCodeOf, NO_CODE } from "./codeFiles.js";
import { ownFolderTest } from "./codeView.js";
import type { Drafts } from "./drafts.js";
import { contractsStamp, importStamp } from "./contractNews.js";
import { STOPPED } from "./contractReader.js";
import { computeFindings, type FindingsInput } from "./findingChecks.js";
import { logFor } from "./git.js";
import { repositoryOf } from "./gitPlace.js";
import type { HiddenOf } from "./history.js";
import { flowDiagram, listFlows } from "./flows.js";
import { logError } from "./logContext.js";
import { CATALOG_KEY, getProps } from "./modelEdits.js";
import { checkProject, type CheckResult } from "./cliReports.js";
import { noticeScope } from "./notices.js";
import { diagramNamed, pinnedDiagrams, type NamedDiagram } from "./pins.js";
import type { ModelSource, Project } from "./project.js";
import { readRules } from "./rules/settings.js";
import { SeenPlaces } from "./seenPlaces.js";
import type { Sight } from "./visibleModel.js";
import { decisionFlags, isoDay } from "../shared/decisionAlerts.js";
import { CANNOT_FILTER, HIDDEN_COMMIT } from "../shared/hidingWords.js";
import { inTheNumber } from "../shared/rules.js";
import {
  KEY_CODE_RULES,
  type AttentionItem,
  type DecisionSummary,
  type DiagramPicture,
  type DraftInfo,
  type HomeDiagrams,
  type HomeSummary,
  type ProjectCard,
  type Thumb,
  type WatchItem,
} from "../shared/types.js";

/** One project as the home page sees it. `load` throws when the model cannot be read. */
export interface HomeProject {
  id: string;
  name: string;
  catalog: boolean;
  /** The project folder: the home page keys each card's notices by a hash of it (`noticeScope`). */
  root: string;
  /** The person's role there has a rule: why a project cannot be read is then not said, since the reason can name any part of it. */
  inPart?: boolean;
  /** `seen`: with `inPart`, what they see of it. `contracts`: the code and the gate its contract files are read through, asked for when the checks run; left out: they are not looked at. `noLinesExpected`: as in `FindingsInput`. */
  load(): { project: Project; drafts: Drafts; seen?: SeenAtHome | null; contracts?: () => NonNullable<FindingsInput["contracts"]>; noLinesExpected?: string };
}

/** What a person with a rule sees of a project, as its server knows it. */
export interface SeenAtHome {
  sight: Sight;
  /** Who they are: a draft of their own keeps its title and its ID in their lists (`Drafts.info`). */
  person: string | null;
  /** What refers to a stored file, for the checks. */
  refSources(): RefSources;
}

const THUMB_W = 240;
const THUMB_H = 140;
/** Pinned diagrams on a project's card: one row (home.css). */
const PINS_ON_CARD = 3;
/** Upcoming dates within this many days are listed under "Watching". */
const WATCH_DAYS = 120;

interface Texts {
  /** The problems of the model and its drafts; a finding a team made a "Problem" is among the findings. */
  errors: string[];
  /**
   * The titles of the open findings that are in the number (`inTheNumber`), and whether key code was left out of the count.
   * `breaking`: how many contract files, or relationships with example data, the open `contract/breaking` findings are of.
   */
  findings: { titles: string[]; breaking: number; keyCodeUnchecked: boolean };
  drafts: { id: string; title: string; behind: number }[];
}
interface CardResult {
  card: ProjectCard;
  /** What the home page says of a project whose card could not be made. */
  problem?: string;
  decisions: DecisionSummary[];
  texts: Texts;
  /** The main model, as the person sees it. */
  main: ModelSource | null;
}
/** By the project or, for a person with a rule, by its sight, which is one for each rule. */
const cardCache = new WeakMap<Project | Sight, { key: string; card: ProjectCard; texts: Texts }>();
const logCache = new Map<string, { at: number; v: ProjectCard["lastCommit"] }>();

function lastCommit(dir: string): ProjectCard["lastCommit"] {
  const hit = logCache.get(dir);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const e = logFor(dir, ["."], 1)[0];
  const v = e ? { sha: e.sha, date: e.date, author: e.author, subject: e.subject } : null;
  logCache.set(dir, { at: Date.now(), v });
  return v;
}

/** The same for a person who cannot see a part of one or more projects: the commit can be of any that its repository holds. */
function shownCommit(dir: string, hidden: readonly HiddenOf[]): ProjectCard["lastCommit"] {
  const last = lastCommit(dir);
  if (!last || !hidden.length) return last;
  const common = repositoryOf(dir);
  const partial = hidden.some((h) => (common === null || h.repositories.includes(common)) && h.partial(last.sha));
  return partial ? { ...last, subject: HIDDEN_COMMIT } : last;
}

/**
 * A diagram or a flow as boxes and lines scaled into a small frame (stored positions; a grid where there are none). Null when there is nothing to draw: no code
 * is read here, so a code diagram has no boxes. `from`: for who draws several of `main`.
 */
export function thumbnail(main: Pick<ModelSource, "workspace" | "sidecar">, key = "landscape", from?: DrawnFrom): Thumb | null {
  let d;
  try {
    d = staticDiagram(main.workspace, key, main.sidecar, NO_CODE, from) ?? flowDiagram(main.workspace, key, main.sidecar);
  } catch {
    return null;
  }
  if (!d || !d.nodes.length) return null;
  const cols = Math.ceil(Math.sqrt(d.nodes.length));
  const raw = d.nodes.map((n, i) => {
    const w = n.size?.w ?? 200;
    const h = n.size?.h ?? 110;
    const p = n.position ?? { x: (i % cols) * 280, y: Math.floor(i / cols) * 180 };
    return { id: n.id, x: p.x, y: p.y, w, h, kind: n.kind, external: n.external };
  });
  // Not Math.min(...all of them): that throws for a diagram of a hundred thousand boxes.
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of raw) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  const pad = 8;
  // Capped, so a diagram of three boxes still looks like a small picture of a diagram.
  const s = Math.min((THUMB_W - 2 * pad) / Math.max(1, maxX - minX), (THUMB_H - 2 * pad) / Math.max(1, maxY - minY), 0.3);
  const ox = (THUMB_W - (maxX - minX) * s) / 2;
  const oy = (THUMB_H - (maxY - minY) * s) / 2;
  const r = (v: number) => Math.round(v * 10) / 10;
  const boxes = raw.map((b) => ({ x: r(ox + (b.x - minX) * s), y: r(oy + (b.y - minY) * s), w: r(b.w * s), h: r(b.h * s), kind: b.kind, external: b.external }));
  const at = new Map(raw.map((b, i) => [b.id, boxes[i]!]));
  const lines: Thumb["lines"] = [];
  for (const e of d.edges) {
    const a = at.get(e.source);
    const b = at.get(e.target);
    if (a && b && a !== b) lines.push([r(a.x + a.w / 2), r(a.y + a.h / 2), r(b.x + b.w / 2), r(b.y + b.h / 2)]);
  }
  return { w: THUMB_W, h: THUMB_H, boxes, lines };
}

const pictureOf = (main: ModelSource, d: NamedDiagram, from?: DrawnFrom): DiagramPicture => ({ ...d, thumb: thumbnail(main, d.key, from) });

/** The decision summaries, read afresh each time: the checklist (assumptions marked wrong) is not part of the model's revision. */
const summaries = (root: string, main: ModelSource): DecisionSummary[] => {
  const wrong = wrongAssumptionIds(root);
  return main.decisions.map((d) => decisionSummary(d, wrong));
};

/** What the card says of the checks: the problems of the model and its drafts, and the findings. */
type Checks = Pick<CheckResult, "modelErrors" | "findings" | "notChecked"> & { isCut?: boolean };

/**
 * `checkProject` for a person with a rule: the problems of main and of each draft as they see them, and the findings of the whole main model
 * without those that tell of something hidden.
 */
function checksSeen(
  project: Project,
  places: SeenPlaces,
  { sight, person, refSources }: SeenAtHome,
  drafts: Drafts,
  draftList: readonly DraftInfo[],
  given: Pick<FindingsInput, "contracts" | "noLinesExpected">,
): Checks {
  const modelErrors = [...places.main.loadErrors];
  for (const { id, title } of draftList) {
    const draft = places.draft(drafts.named(id, sight, person));
    modelErrors.push(...(draft ? draft.loadErrors.map((e) => `Draft "${title}": ${e}`) : [`Draft "${title}" cannot be read.`]));
  }
  const { workspace, decisions, decisionsDir, sidecar, root } = project;
  const source = diskCodeOf(project);
  const {
    items,
    notChecked,
    contracts: found,
  } = computeFindings({
    workspace,
    decisions,
    decisionsDir,
    index: indexOrNull(workspace),
    rules: readRules(sidecar),
    tagGroups: sidecar.tagGroups,
    characteristics: sidecar.characteristics,
    hidden: places.main.hidden,
    code: { source, own: ownFolderTest(project, source) },
    ...given,
    scan: { root },
    attachments: { store: new AttachmentStore(attachmentsPath(root), { readOnly: true }), sources: refSources(), refs: (src) => versionRefs(project, src) },
    checklist: { open: () => new ChecklistStore(checklistPath(root), { readOnly: true }) },
  });
  // For this person the reasons do not say what stopped.
  return { modelErrors, findings: items.map((i) => i.finding), notChecked, isCut: !!found?.isCut };
}

const NO_TEXTS: Texts = { errors: [], findings: { titles: [], breaking: 0, keyCodeUnchecked: false }, drafts: [] };

/** A project's card and its decision summaries. One that cannot be made is a card that says so: the other projects of the hub stay readable. */
export function projectCard(p: HomeProject, hidden: readonly HiddenOf[] = []): CardResult {
  try {
    return readCard(p, hidden);
  } catch (e) {
    // Everybody who can open the project reads the card, and the message can name a path of this computer.
    logError(`The home page could not read the project "${p.id}":`, e);
    const problem = "dp stopped while it read this project. The server log says why.";
    return { card: errorCard(p, problem), problem, decisions: [], texts: NO_TEXTS, main: null };
  }
}

/** The card, cached until the model, the drafts, the code import or a contract file of the project change. */
function readCard(p: HomeProject, hidden: readonly HiddenOf[]): CardResult {
  const cannot = (said: string, problem: string): CardResult => ({ card: errorCard(p, said), problem, decisions: [], texts: NO_TEXTS, main: null });
  let project: Project;
  let drafts: Drafts;
  let seen: SeenAtHome | null | undefined;
  let contracts: ReturnType<HomeProject["load"]>["contracts"];
  let noLinesExpected: string | undefined;
  try {
    ({ project, drafts, seen, contracts, noLinesExpected } = p.load());
    project.reloadIfChanged();
  } catch (e) {
    const { message } = e as Error;
    return p.inPart ? cannot(CANNOT_FILTER, CANNOT_FILTER) : cannot(message, `The model cannot be loaded: ${message}`);
  }
  const places = seen && new SeenPlaces(seen.sight, project, drafts);
  if (places?.main.hidden.everything) return cannot(CANNOT_FILTER, CANNOT_FILTER);
  const main = places?.main ?? project;
  const draftList = drafts.list(seen?.sight, seen?.person);
  // For a person with a rule the title of a draft can change with what is in it.
  const drawn = (d: DraftInfo): string => (seen ? JSON.stringify([d.id, d.behind, d.title]) : `${d.id}:${d.behind}`);
  const key = `${project.revision}|${draftList.map(drawn).join(",")}|${importStamp(project.dir)}|${contractsStamp(project)}`;
  const cached = seen?.sight ?? project;
  const hit = cardCache.get(cached);
  if (hit?.key === key) return { card: { ...hit.card, lastCommit: shownCommit(project.dir, hidden) }, decisions: summaries(project.root, main), texts: hit.texts, main };

  const ws = main.workspace;
  let counts: ProjectCard["counts"] = { people: 0, systems: 0, containers: 0, components: 0, relationships: 0, flows: 0, decisions: main.decisions.length };
  let linked = 0;
  let pinned: NamedDiagram[] = [];
  let from: DrawnFrom | undefined;
  try {
    from = drawnFrom(ws);
    const { idx } = from;
    for (const id of idx.elements.keys()) {
      const k = idx.kindOf(id);
      if (k === "person") counts.people++;
      else if (k === "softwareSystem") counts.systems++;
      else if (k === "container") counts.containers++;
      else counts.components++;
      if (getProps(idx.el(id))[CATALOG_KEY]) linked++;
    }
    counts = { ...counts, relationships: idx.relationships.size, flows: listFlows(ws).length };
    pinned = pinnedDiagrams(ws, main.sidecar, undefined, from);
  } catch {
    /* duplicate IDs: reported as an error below */
  }
  // Before the checks: they can read a model that has just changed on disk again, and the pictures are of the version that was counted.
  const thumb = thumbnail(main, "landscape", from);
  const pins = pinned.slice(0, PINS_ON_CARD).map((d) => pictureOf(main, d, from));
  const given = { contracts: contracts?.(), noLinesExpected };
  const check: Checks = seen && places ? checksSeen(project, places, seen, drafts, draftList, given) : checkProject(project, given);
  // The same number as the Findings button and the bell. The problems of the model have their own item, so nothing is counted twice.
  const open = check.findings.filter((f) => !f.acknowledged && inTheNumber(f));
  // The item names one: a problem before a warning.
  const titles = [...open.filter((f) => f.severity === "error"), ...open.filter((f) => f.severity !== "error")].map((f) => f.title);
  const breaking = open.filter((f) => f.rule === "contract/breaking").map((f) => f.evidence.find((e) => "path" in e)?.path ?? JSON.stringify(f.target));
  const card: ProjectCard = {
    id: p.id,
    name: p.name || ws.name,
    description: ws.description || "",
    error: null,
    catalog: p.catalog,
    counts,
    linked,
    drafts: { open: draftList.length, behind: draftList.filter((d) => d.behind > 0).length },
    problems: { errors: check.modelErrors.length, warnings: open.length },
    lastCommit: null,
    thumb,
    pins,
    morePins: Math.max(0, pinned.length - PINS_ON_CARD),
    noticeScope: noticeScope(p.root),
    ...(seen ? { partial: true as const } : {}),
  };
  const decisions = summaries(project.root, main);
  // Problems and drafts behind main are listed under "Needs attention".
  const texts: Texts = {
    errors: check.modelErrors,
    // No code file is opened here (COD-15), so the key code of a project is not in this count.
    findings: { titles, breaking: new Set(breaking).size, keyCodeUnchecked: check.notChecked.some((n) => n.rules.includes(KEY_CODE_RULES.fileMissing)) },
    drafts: draftList.filter((d) => d.behind > 0).map((d) => ({ id: d.id, title: d.title, behind: d.behind })),
  };
  // What was not finished in time is worked out again the next time.
  if (!check.isCut && !check.notChecked.some((n) => n.reason.includes(STOPPED))) cardCache.set(cached, { key, card, texts });
  return { card: { ...card, lastCommit: shownCommit(project.dir, hidden) }, decisions, texts, main };
}

function errorCard(p: HomeProject, error: string): ProjectCard {
  return {
    id: p.id,
    name: p.name || p.id,
    description: "",
    error,
    catalog: p.catalog,
    counts: { people: 0, systems: 0, containers: 0, components: 0, relationships: 0, flows: 0, decisions: 0 },
    linked: 0,
    drafts: { open: 0, behind: 0 },
    problems: { errors: 1, warnings: 0 },
    lastCommit: null,
    thumb: null,
    pins: [],
    morePins: 0,
    noticeScope: noticeScope(p.root),
    ...(p.inPart ? { partial: true as const } : {}),
  };
}

/**
 * The diagrams and flows asked for, for those that a person opened last (CAN-14): in the order asked, each once, as the person sees them on
 * main. One that is gone, one that is hidden and one of a project that is not among `projects` or cannot be read are left out alike.
 */
export function homeDiagrams(projects: readonly HomeProject[], asked: readonly { project: string; key: string }[]): HomeDiagrams["diagrams"] {
  /** The main model of a project as they see it; null when it cannot be read. */
  const mainOf = (p: HomeProject | undefined): { name: string; main: ModelSource; from: DrawnFrom } | null => {
    if (!p) return null;
    try {
      const { project, seen } = p.load();
      project.reloadIfChanged();
      const view = seen && seen.sight.see(project);
      if (view?.hidden.everything) return null;
      const main = view ?? project;
      return { name: p.name || main.workspace.name, main, from: drawnFrom(main.workspace) };
    } catch {
      return null; // its card says so
    }
  };
  const read = new Map<string, ReturnType<typeof mainOf>>();
  const done = new Set<string>();
  return asked.flatMap(({ project, key }) => {
    const id = JSON.stringify([project, key]);
    if (done.has(id)) return [];
    done.add(id);
    let at = read.get(project);
    if (at === undefined) read.set(project, (at = mainOf(projects.find((p) => p.id === project))));
    try {
      const d = at && diagramNamed(at.main.workspace, at.from.idx, key);
      return at && d ? [{ project, projectName: at.name, ...pictureOf(at.main, d, at.from) }] : [];
    } catch {
      return []; // a file that is broken there takes no other diagram with it
    }
  });
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};

/** Everything the home page shows. `extra`: attention items from the shared catalog (hub), and what the person cannot see of each project where their role has a rule. */
export function homeSummary(
  name: string,
  mode: "single" | "hub",
  projects: HomeProject[],
  extra: { attention?: AttentionItem[]; shared?: HomeSummary["shared"]; catalogUpdates?: HomeSummary["catalogUpdates"]; hidden?: readonly HiddenOf[] } = {},
): HomeSummary {
  const today = isoDay();
  const soon = addDays(today, WATCH_DAYS);
  const cards: ProjectCard[] = [];
  const attention: AttentionItem[] = [];
  const watch: WatchItem[] = [];
  const decisions: HomeSummary["decisions"] = [];

  for (const p of projects) {
    const { card, problem, decisions: decs, texts, main } = projectCard(p, extra.hidden);
    cards.push(card);
    if (problem !== undefined || !main) {
      attention.push({ kind: "errors", severity: "error", project: p.id, text: problem ?? "", target: null });
      continue;
    }
    if (texts.errors.length) {
      attention.push({
        kind: "errors",
        severity: "error",
        project: p.id,
        text: `${texts.errors.length} model problem${texts.errors.length === 1 ? "" : "s"}: ${texts.errors[0]}`,
        target: { type: "diagram", id: "landscape" },
      });
    }
    const { titles, breaking, keyCodeUnchecked } = texts.findings;
    // Contracts that can break a consumer come first, in words; else the first title.
    const first = breaking ? `${breaking} contract${breaking === 1 ? "" : "s"} changed in a way that can break a consumer` : titles[0];
    if (titles.length) {
      attention.push({
        kind: "finding",
        severity: "info",
        project: p.id,
        text: `${titles.length} finding${titles.length === 1 ? "" : "s"} to look at: ${first}${keyCodeUnchecked ? " (key code is checked on the Findings page)" : ""}`,
        target: { type: "page", id: "findings" },
      });
    }
    for (const d of texts.drafts) {
      attention.push({
        kind: "draft-behind",
        severity: "info",
        project: p.id,
        text: `Draft "${d.title}" is ${d.behind} change${d.behind === 1 ? "" : "s"} behind main`,
        target: { type: "draft", id: d.id },
      });
    }
    for (const d of decs) {
      decisions.push({ ...d, project: p.id });
      // One line per decision that needs a look (the rule behind the top-bar badge, CAN-10), naming all its flags.
      const flags = decisionFlags(d, today);
      // "Proposed" adds nothing to a line that already says why it needs a look.
      const shownFlags = flags.some((f) => f.tone === "warn") ? flags.filter((f) => f.kind !== "proposed") : flags;
      if (flags.length)
        attention.push({
          kind: "decision",
          severity: flags.some((f) => f.tone === "warn") ? "warn" : "info",
          project: p.id,
          text: `${d.id} ${d.title}: ${shownFlags.map((f) => f.text.toLowerCase()).join(", ")}`,
          target: { type: "decision", id: d.id },
        });
      if (d.status !== "accepted" && d.status !== "proposed") continue;
      if (d.reviewBy > today && d.reviewBy <= soon) watch.push({ project: p.id, decision: d.id, title: d.title, kind: "review", text: "Review", date: d.reviewBy });
      if (d.kind === "deferred" && d.decideBy > today && d.decideBy <= soon) watch.push({ project: p.id, decision: d.id, title: d.title, kind: "decide", text: "Decide by", date: d.decideBy });
      if (d.kind === "time-boxed" && d.expires > today && d.expires <= soon) watch.push({ project: p.id, decision: d.id, title: d.title, kind: "expires", text: "Expires", date: d.expires });
    }
    // Open triggers need the full records.
    for (const d of main.decisions) {
      if (d.error !== undefined || (d.status !== "accepted" && d.status !== "proposed")) continue;
      for (const t of d.triggers)
        if (!t.met) watch.push({ project: p.id, decision: d.id, title: d.title, kind: "trigger", text: t.alternative ? `${t.text} (→ ${t.alternative})` : t.text, date: null });
    }
  }
  attention.push(...(extra.attention ?? []));
  const order = { error: 0, warn: 1, info: 2 } as const;
  attention.sort((a, b) => order[a.severity] - order[b.severity]);
  watch.sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  decisions.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return { name, mode, projects: cards, attention, watch, decisions: decisions.slice(0, 20), shared: extra.shared ?? null, catalogUpdates: extra.catalogUpdates ?? [] };
}
