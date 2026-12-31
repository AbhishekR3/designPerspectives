/**
 * From what dp's routes answer to the text of a tool's answer (Wave 36, PRO-12). Pure: no file, no request. (Of `get_context` only a decision is
 * made here: its other texts come from the route, agentContext.ts.)
 *
 * Whoever may edit the model chose its texts, and a model takes what it reads for instructions when it can. So each text of the model, an ID
 * and a title too, is a row of a fenced block, on one line and masked (assistant/dataBlocks.ts), and what stands outside a block is dp's own.
 * The masking takes "session-cache: Session Cache" for a key with a secret value, so no row has a colon or a "=" right behind an ID, a path or
 * a name (`withName`), and what is a value behind such a name is masked before the row is written (`behindName`).
 * An answer has at most AGENT_TEXT_MAX characters: a list that has no room for all gives its first ones, and says how many are left and how to
 * get them. Nothing here takes a whole route answer on: `AppState` holds folders of this computer and the name of who asks.
 */

import { AGENT_TEXT_MAX, DATA_IN_BLOCKS, versionWords, within } from "../assistant/agentText.js";
import { webOriginPath } from "../assistant/contextPack.js";
import { behindName, block, clean, fitting, inCharacters, masked, roomOfAll, rowOf, shareOut, type Entry } from "../assistant/dataBlocks.js";
import { KIND_WORDS } from "../shared/elementsCsv.js";
import { builtFor } from "../shared/hidingWords.js";
import { readImpact, signed } from "../shared/characteristics.js";
import { isGap, isRuleId, ruleDef, ruleTitle } from "../shared/rules.js";
import { DECISION_KIND_INFO } from "../shared/types.js";
import * as texts from "./texts.js";
import type {
  AppState,
  BatchAnswer,
  BmoFindHit,
  ChangesResponse,
  CodingPlan,
  Decision,
  DecisionLink,
  DecisionStatus,
  DraftInfo,
  Finding,
  FindingSeverity,
  FindingsResponse,
  FindResponse,
  ObjectTarget,
  PlanItem,
  PlanMoved,
  PlanSteps,
  Removed,
} from "../shared/types.js";

// ------------------------------------------------------------------ an answer made of blocks

/** A list of an answer. All its words are dp's own; only `entries` hold texts of the model. */
interface List {
  title: string;
  /** What has to be said of the list before it. */
  about?: string;
  entries: readonly Entry[];
  /** What the entries are, when they are no things that one can count: "lines". */
  unit?: string;
  /** How to get what there is no room for. */
  rest: string;
  /** What has to be said of the list below it. */
  after?: string;
}

const entry = (rows: readonly string[], rank: Entry["rank"] = 0): Entry => ({ rows: rows.map(rowOf), rank });
/** An ID with what it stands for: `session-cache (Session Cache)`. */
const withName = (id: string, text: string | undefined): string => (text ? `${id} (${behindName(id, text)})` : id);
/** The lines of a file that are meant, behind its path. */
const linesIn = (from: number | undefined, to = from): string => (from === undefined ? "" : to === from ? `, line ${from}` : `, lines ${from} to ${to}`);
/** One line out of a file. One that ends at `SESSION_SECRET=` gets an end of its own: else the row below it is masked, as the value. */
const lineOut = (text: string): string => (/[:=]\s*$/.test(text) ? `\`${text.trimEnd()}\`` : text);
/** Below another row, when there is something. */
const under = (...texts: (string | undefined)[]): string[] => texts.flatMap((t) => (t?.trim() ? [`  ${t}`] : []));

/** The paragraphs of `head`, then each list that holds something as a block with its title. */
function answer(head: readonly string[], lists: readonly List[]): string {
  const shown = lists.filter((l) => l.entries.length);
  return within(AGENT_TEXT_MAX, (room) => {
    const shares = shareOut(
      room,
      shown.map((l) => ({ need: roomOfAll(l.entries, inCharacters), part: 1 })),
    );
    const parts = [...head, ...(shown.length ? [DATA_IN_BLOCKS] : [])];
    shown.forEach((l, i) => {
      const { rows, left } = fitting(l.entries, shares[i] ?? 0, inCharacters);
      parts.push(`## ${l.title}`, ...(l.about ? [l.about] : []));
      if (rows.length) parts.push(block(rows).trimEnd());
      if (left.length) parts.push(`${left.length} more ${l.unit ? `${l.unit} ` : ""}${rows.length ? "are not here" : "have no room here"}. ${l.rest}`);
      if (l.after) parts.push(l.after);
    });
    return { text: `${parts.join("\n\n")}\n` };
  }).text;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const refOf = (draft: DraftInfo | null): string => (draft ? `draft:${draft.id}` : "main");
/** What is said of a version before its texts: which one it is, and for whom it was made. */
const about = (state: AppState, draft: DraftInfo | null): string[] => [versionWords(refOf(draft)), ...(state.partial ? [clean(builtFor(state.partial.role))] : [])];

// ------------------------------------------------------------------ a refusal

/** The most of what a route said. The longest that dp makes by itself are the mistakes in a list of operations, ten with a line each. */
const REASON_MAX = 8_000;

/** Why dp refused something: a sentence of dp's that is always the same, then what the route said, with a row for each of its lines. That can quote names and IDs of the model, and a piece of a file. */
export function reasonText(sentence: string, said: string): string {
  const { rows, left } = fitting(
    said.split("\n").map((l) => entry([l])),
    REASON_MAX,
    inCharacters,
  );
  return [`${sentence} ${texts.REASON}`, block(rows).trimEnd(), ...(left.length ? [texts.REASON_CUT] : [])].join("\n\n");
}

// ------------------------------------------------------------------ projects and drafts

/** The projects of a hub that an agent can use, as a block. */
export const projectsText = (places: readonly { id: string | null; name: string }[]): string =>
  answer([], [{ title: "Projects", entries: places.map(({ id, name }) => entry([id === null || id === name ? name : withName(id, name)])), rest: "" }]).trimEnd();

/** Newest first; of the same day, as dp lists them. */
export const newestFirst = (drafts: readonly DraftInfo[]): DraftInfo[] => [...drafts].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));

/** The drafts as a block, for a refusal that has to name them. */
export const draftNames = (drafts: readonly DraftInfo[]): string =>
  answer([], [{ title: "Drafts", entries: newestFirst(drafts).map((d) => entry([withName(d.id, d.title)])), rest: "`get_plan` without `draft` lists them." }]).trimEnd();

/** How many objects a draft adds, changes and removes; null: not worked out. */
export type DraftCounts = ReadonlyMap<string, ChangesResponse["summary"]>;

function countsText(s: ChangesResponse["summary"] | undefined): string {
  if (!s) return "";
  const parts = [s.added && `${s.added} added`, s.changed && `${s.changed} changed`, s.removed && `${s.removed} removed`].filter(Boolean);
  return `changes: ${parts.join(", ") || "none"}`;
}

/** `GET /api/state` as the list of drafts. */
export function draftsText(state: AppState, counts: DraftCounts): string {
  const rows = (d: DraftInfo): string[] => [
    withName(d.id, d.title),
    ...under(
      behindName(d.title, d.description),
      // Not by whom: an LLM has no use for the names of accounts.
      [`started ${d.created}`, d.changed && `last changed ${d.changed.at.slice(0, 10)}`, d.imported && "made by an import"].filter(Boolean).join(", "),
      d.agent && "an agent changed it",
      countsText(counts.get(d.id)),
      d.plannedFiles ? count(d.plannedFiles, "planned code edit") : "",
      d.behind ? `the main model has ${count(d.behind, "change")} since it was started` : "",
      d.branch && `branch ${d.branch}`,
      d.link && `link ${d.link}`,
      d.partial ? "it also touches parts that this role cannot see" : "",
    ),
  ];
  const drafts = newestFirst(state.drafts);
  return answer(
    [
      `${count(drafts.length, "draft")}. A draft is a planned change of the architecture: nothing of it is in the main model until a person applies it. \`get_plan\` with \`draft\` has the plan of one, and the other tools take \`draft\` too.`,
      ...(state.partial ? [clean(builtFor(state.partial.role))] : []),
    ],
    [{ title: "Drafts, the newest first", entries: drafts.map((d) => entry(rows(d))), rest: "`get_plan` with the title of a draft has it, if you know it." }],
  );
}

// ------------------------------------------------------------------ search

type Element = AppState["elements"][number];

/** What a hit is in or between, from the answer of the same version. */
function whereOf(hit: BmoFindHit, state: AppState, elements: ReadonlyMap<string, Element>): string {
  switch (hit.kind) {
    case "element": {
      const above: string[] = [];
      const seen = new Set([hit.id]);
      for (let at = elements.get(hit.id)?.parentId; at && !seen.has(at); at = elements.get(at)?.parentId) {
        seen.add(at);
        above.push(`${elements.get(at)?.name ?? at} (${at})`);
      }
      return above.length ? `in ${above.join(", in ")}` : "";
    }
    case "relationship": {
      const line = state.relationships.find((r) => r.id === hit.id);
      return line ? `from ${line.sourceId} to ${line.destinationId}` : "";
    }
    case "decision": {
      const d = state.decisions.find((x) => x.id === hit.id);
      return d ? `${d.status}, ${d.date}${d.affects.length ? `, about ${d.affects.join(", ")}` : ""}` : "";
    }
    case "sticky":
    case "comment":
    case "role":
    case "reference":
    case "doc":
      return "";
    default: {
      const never: never = hit.kind;
      return never;
    }
  }
}

/** The first row of a hit. An ID is there where a tool takes it or a person finds the thing by it; the titles of the others say what they are. */
function hitName({ kind, id, title }: BmoFindHit, state: AppState, elements: ReadonlyMap<string, Element>): string {
  switch (kind) {
    case "element":
      return `${KIND_WORDS[elements.get(id)?.kind ?? ""] ?? "Part"} ${withName(id, title)}`;
    case "relationship":
      return `Relationship ${withName(id, title)}`;
    case "reference":
      return `Reference note ${withName(id, title)}`;
    case "doc":
      return `Help of dP: ${title}`;
    case "comment":
      return `Comment: ${title}`;
    case "decision":
      return `Decision ${withName(id, state.decisions.find((d) => d.id === id)?.title)}`;
    case "sticky":
    case "role":
      return title;
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** `GET /api/find` with the `GET /api/state` of the same version. */
export function searchText(found: FindResponse, state: AppState, draft: DraftInfo | null): string {
  const elements = new Map(state.elements.map((e) => [e.id, e]));
  const hit = (h: BmoFindHit): Entry => entry([hitName(h, state, elements), ...under(whereOf(h, state, elements), h.snippet)]);
  const { files, cut, problem } = found.files;
  const inModel = found.hits.length ? `${count(found.hits.length, "hit")} in the model, the best first.` : "No name, description, note, comment or decision has these words.";
  const inFiles = files.length ? `${count(files.length, "piece")} of files.` : problem ? "" : "No file has them.";
  return answer(
    [
      `${inModel} ${inFiles}`.trim(),
      ...about(state, draft),
      ...(problem ? [`Not all files were searched: ${clean(problem)}`] : []),
      ...(cut ? [`Not all files were gone through: ${clean(cut)}`] : []),
    ],
    [
      {
        title: "In the model",
        about: "`get_context` takes the ID of a part or a relationship, and the number of a decision.",
        entries: found.hits.map(hit),
        rest: "Search for other words, or for one of the `kinds`.",
      },
      {
        title: "In files",
        entries: files.map((f) =>
          entry([
            `${f.path ?? `attached file ${f.name}`}${linesIn(f.from, f.to)}${f.title ? ` (${f.title})` : ""}`,
            ...under(f.line === undefined ? lineOut(f.text) : `line ${f.line}: ${lineOut(f.text)}`),
          ]),
        ),
        rest: "Search for other words.",
      },
    ],
  );
}

// ------------------------------------------------------------------ the plan of a draft

/** The ID of the part or the relationship that a step is about, as `get_context` takes it. */
const partOf = (item: Pick<PlanItem, "id">): string => /^(?:el|rel):(.+):[a-z]+$/.exec(item.id)?.[1] ?? "";

const STEP_WORDS: Record<Exclude<PlanItem["kind"], "file">, string> = {
  build: "Build",
  change: "Change",
  remove: "Remove",
  connect: "Connect",
  disconnect: "Disconnect",
  model: "Model",
};

/** A row `A → B: what for [technology]` of core/codingPlan.ts, with `behindName` for what it is for. */
function lineOfPlan(row: string): string {
  const at = row.indexOf(": ");
  const technology = / \[[^[\]]*\]$/.exec(row)?.[0] ?? "";
  return at < 0 ? row : `${row.slice(0, at)}: ${behindName(row.slice(0, at), row.slice(at + 2, row.length - technology.length))}${technology}`;
}

/** A tag as JSON has it. */
const TAG = /"((?:[^"\\]|\\.)*)":"((?:[^"\\]|\\.)*)"/g;

/** The rows below a step, with `behindName` for each text that a person wrote behind a name. */
function detailsOf({ id, title, details }: PlanItem): string[] {
  const name = /"(.+?)"/.exec(title)?.[1] ?? title.split(": ", 1)[0] ?? "";
  const [isFlow, isNew] = [id.startsWith("flow:"), /^el:.*:add$/s.test(id)];
  return details.map((row, i) => {
    const label = /^(?:Description|Tags|Connections): /.exec(row)?.[0] ?? "";
    const text = row.slice(label.length);
    switch (label) {
      case "Description: ":
        // What it was, and what it is.
        return (
          label +
          text
            .split(" → ")
            .map((t) => behindName(name, t))
            .join(" → ")
        );
      case "Tags: ":
        return row.replace(TAG, (_, group: string, value: string) => `"${group}":"${behindName(group, value)}"`);
      case "Connections: ":
        return label + text.split("; ").map(lineOfPlan).join("; ");
      default:
        // The first row of a new part is its description, when it has one.
        return isFlow ? lineOfPlan(row) : isNew && i === 0 && !row.startsWith("Code: ") ? behindName(name, row) : row;
    }
  });
}

function stepOf(item: PlanItem): Entry {
  const id = partOf(item);
  const state = item.status === "info" ? "" : item.evidence && `state: ${item.evidence}`;
  // Of a planned code edit dp says where a person finds its text, and an agent cannot go there: `FILE_EDITS` says what it has to know.
  if (item.kind === "file") return entry([item.title, ...under(state)]);
  return entry([`[${STEP_WORDS[item.kind]}] ${lineOfPlan(item.title)}`, ...under(item.section && `where: ${item.section}`, id && `ID: ${id}`, ...detailsOf(item), state)]);
}

/** What dp does with the planned code edits of a draft (`Drafts.codeConflicts`): an apply writes each, and is refused when a file is neither what the edit was made from nor what it makes. */
const FILE_EDITS =
  "A person wrote these edits into the draft. dP writes them into the code folder when a person applies the draft, so do not make them yourself, and leave these files as they are until then. When one of them is neither as it was when the edit was planned nor as the edit makes it, dP refuses to apply the draft with its code edits. Their text is not here: ask the person when your code depends on it.";

/** Whether a "Connect" step is done dp sees by an import alone (`evaluate` in core/codingPlan.ts), and the plan does not say of a step what kind of call it is. */
const ONLY_IMPORTS =
  'For a step "Connect" dP looks only for an import from the one part into the other. A call over the network or a message has none, so such a step stays here even when it is done: look into the code, and do not add an import for dP.';

/** The other way round: with no import from the start, a step "Disconnect" is done at once as far as dp can tell. */
const NO_IMPORT_LEFT =
  'A step "Disconnect" is here when dP finds no import from the one part into the other. dP cannot see a call over the network or a message, so look into the code whether one is left.';

/** dp makes the version, so it stands outside the blocks. */
const versionOfDraft = (version: string): string => `The version of the draft is \`${version}\`. To change something in it, call \`propose_draft\` with \`draft\` and this \`version\`.`;

/** A decision that a draft adds, changes or takes out, and what it is there; `status` is null for one that is gone. */
export interface PlannedDecision {
  id: string;
  title: string;
  change: "added" | "changed" | "removed";
  status: DecisionStatus | null;
}

/** `GET /api/drafts/:id/plan`, checked against the code folder. */
export function planText(plan: CodingPlan, state: AppState, draft: DraftInfo, decisions: readonly PlannedDecision[] = []): string {
  // The edits that dp makes itself are no work for an agent, so they are counted and listed on their own.
  const edits = plan.items.filter((i) => i.kind === "file");
  const steps = plan.items.filter((i) => i.kind !== "file");
  const of = (status: PlanItem["status"]): Entry[] => steps.filter((i) => i.status === status).map(stepOf);
  const n = (status: PlanItem["status"]): number => steps.filter((i) => i.status === status).length;
  const [manual, unchecked] = [n("manual"), n("unchecked")];
  const work = steps.length - n("info");
  // A step that dp cannot look up is not done as far as it knows: "0 to do" beside it read as "finished".
  const unknown = manual + unchecked;
  const states = [`${n("done")} done`, `${n("open")} to do`, ...(unknown ? [`${unknown} that dP cannot tell: look into the code for ${unknown === 1 ? "it" : "each"}`] : [])].join(", ");
  // What dp cannot look up is not done as far as it knows, whatever the agent builds: asking again gives the same ones. So it is for a call that has no import.
  const askPerson = "A person sees all of them in the coding plan of the draft in dP: ask the person for the others";
  const rest = `Build the first ones, then ask again. ${askPerson} when the same ones come back.`;
  const sameAgain = `Asking again gives the same ones. ${askPerson}.`;
  return answer(
    [
      work
        ? `The plan of a draft has ${count(work, "step")}: ${states}.`
        : plan.items.length
          ? `The plan of a draft: it has no code for you to write.${edits.length ? "" : " It changes only what the model says."}`
          : "The plan of a draft: nothing is planned in it yet.",
      versionOfDraft(plan.version),
      ...(edits.length ? [`It holds ${count(edits.length, "code edit")} that dP makes itself.`] : []),
      ...(state.partial ? [clean(builtFor(state.partial.role))] : []),
      ...(work + edits.length && plan.checkedAgainst ? ["What is done was looked up in the code folder as it is now. dP sees files and imports there, not whether the code does what it should."] : []),
      ...(work + edits.length && !plan.checkedAgainst ? ["dP could not look into the code folder, so it does not know what is done."] : []),
      ...(plan.branch ? ["The draft names a git branch for this work. dP looked at the code folder as it is, whatever branch is checked out there."] : []),
      ...(work ? ["`get_context` with an ID below and this draft says more about a part, and `check` with this draft says what the change breaks."] : []),
    ],
    [
      {
        title: "The draft",
        entries: [entry([withName(plan.draftId, plan.title), ...under(behindName(plan.title, plan.description), plan.branch && `branch ${plan.branch}`, plan.link && `link ${plan.link}`)])],
        rest: "",
      },
      {
        title: "Decisions of the draft",
        about: "`get_context` with the number and this draft has the whole text.",
        entries: decisions.map((d) => entry([`Decision ${withName(d.id, d.title)}`, `  ${d.change} in the draft${d.status ? `, ${d.status}` : ""}`])),
        rest: "`search` with the draft and the kind `decision` finds the others.",
      },
      { title: "To do", about: steps.some((i) => i.status === "open" && i.kind === "connect") ? ONLY_IMPORTS : undefined, entries: of("open"), rest },
      { title: "To check by hand", about: "The model does not say enough for dP to look these up, so each may be done or not.", entries: of("manual"), rest: sameAgain },
      { title: "Not checked", about: "dP could not look these up, so each may be done or not.", entries: of("unchecked"), rest: sameAgain },
      { title: "Code edits that dP makes when the draft is applied", about: FILE_EDITS, entries: edits.map(stepOf), rest: "A person sees them in the draft in dP." },
      { title: "Changes of the model alone, with no code work", entries: of("info"), rest: "`get_context` with the draft has the parts as they will be." },
      { title: "Done", about: steps.some((i) => i.status === "done" && i.kind === "disconnect") ? NO_IMPORT_LEFT : undefined, entries: of("done"), rest: "They need no work." },
    ].map((l) => ({ ...l, title: draft.partial && l.title === "The draft" ? "The draft, of which this role sees only a part" : l.title })),
  );
}

// ------------------------------------------------------------------ what a proposal did

/** The steps of a plan that are work: not the edits that dp makes itself, nor what only the model says. */
const workIn = (n: PlanMoved["before"]): number => n.build + n.change + n.remove + n.connect + n.disconnect;

function movedOf({ added, changed, removed }: PlanMoved): Entry[] {
  const steps = (how: string, { steps, more }: PlanSteps): Entry[] => [
    ...steps.map((s) => entry([`${how}: ${s.kind === "file" ? "" : `[${STEP_WORDS[s.kind]}] `}${lineOfPlan(s.title)}`, ...under(partOf(s) && `ID: ${partOf(s)}`)])),
    ...(more ? [entry([`${how}: ${more} more`])] : []),
  ];
  return [...steps("new", added), ...steps("changed", changed), ...steps("gone", removed)];
}

/** What went that is no line of its own, or that has no room among the lines. */
const alsoGone = ({ leftOut, diagrams, looks }: Removed): string => {
  const more = [
    ...(leftOut ? [`${leftOut} more that dP does not name here`] : []),
    ...(diagrams ? [count(diagrams, "diagram")] : []),
    ...(looks ? [`${looks} stored ${looks === 1 ? "place or style" : "places and styles"} of boxes and lines`] : []),
  ];
  return more.length ? ` Also gone: ${more.join(", ")}.` : "";
};

/** No operation of a list changes a flow, so what an agent took out of one it cannot put back. */
const FLOWS_LOST = "Flow steps cannot be changed with this tool: a person has to add them in dP, so name each flow of this list to the person.";

/** The answer of `POST /api/edits`, or of `POST /api/drafts` with a list (`isNew`). `state`: the main model as the agent sees it, from before. */
export function proposedText(done: BatchAnswer, state: AppState, draft: { id: string; title: string }, isNew: boolean): string {
  const { added, changed, removed, unchanged, gone, plan } = done;
  const didSomething = added.length + changed.length + removed.length + gone.lines.length > 0;
  const list = (title: string, entries: readonly string[], about?: string): List => ({ title, about, entries: entries.map((e) => entry([e])), rest: "A person sees all of it in the draft in dP." });
  return answer(
    [
      didSomething
        ? isNew
          ? "A new draft has these changes."
          : "The draft has these changes now."
        : isNew
          ? "A new draft was made, and it has no change in it: the main model says all of this already."
          : "The draft says all of this already, so nothing was changed.",
      "Nothing of it is in the main model. A person looks at the draft in dP, and applies it or takes single changes out.",
      versionOfDraft(done.version),
      ...(didSomething ? ["Call `check` with the draft now: it says what the change breaks and what is still missing."] : []),
      ...(state.partial ? [clean(builtFor(state.partial.role))] : []),
    ],
    [
      list("The draft", [withName(draft.id, draft.title)]),
      list(
        "Added",
        added.map((a) => `${a.id} (${a.type}, operation ${a.place}${a.ref ? `, ${a.ref} in the list` : ""})`),
        "Each with the ID that it has from now on.",
      ),
      list("Changed", changed),
      list("Removed", removed),
      list(
        "The same already",
        unchanged.map((u) => `${u.id} (operation ${u.place})`),
        "The draft said this before, so nothing was done.",
      ),
      {
        ...list(
          "Everything that is gone",
          gone.lines.map((g) => g.line),
          `What you removed and what went with it, also what people had set on it. Tell the person when it is more than you meant.${alsoGone(gone)}`,
        ),
        after: gone.lines.some((g) => g.kind === "flow") ? FLOWS_LOST : undefined,
      },
      ...(plan
        ? [
            {
              title: "How the plan of the draft moved",
              about: `It has ${count(workIn(plan.after), "step")} for the code now, and had ${workIn(plan.before)} before. Changes of the model alone are listed too.`,
              entries: movedOf(plan),
              rest: "`get_plan` with the draft has the whole plan.",
            },
          ]
        : []),
    ],
  );
}

// ------------------------------------------------------------------ a decision

/** What the status of a decision means for a change. */
const STANDS: Record<DecisionStatus, string> = {
  accepted: "It is accepted, so it holds: a change against it needs a new decision first.",
  proposed: "It is only proposed: nobody has accepted it yet.",
  rejected: "It was rejected: what it says was decided against.",
  deprecated: "It is deprecated: it does not hold any more.",
  superseded: "It is superseded: it does not hold any more.",
};

/** The most of one row of a long text: a longer line goes on in the next row. */
const PIECE = 2000;

function* piecesOf(line: string): Generator<string> {
  let rest = line;
  while (rest.length > PIECE) {
    const space = rest.lastIndexOf(" ", PIECE);
    const at = space > PIECE / 2 ? space : PIECE;
    yield rest.slice(0, at);
    rest = rest.slice(at).trimStart();
  }
  yield rest;
}

/**
 * A text that a person wrote over several lines, as rows, with nothing of it cut away: each line has its own, with its indent, and a blank line
 * stays between paragraphs. Each starts with two spaces, so none looks like a heading of dp's or like the start of a block. It is masked before it is taken apart, because a secret can go over several lines.
 */
function written(text: string): Entry[] {
  const entries: Entry[] = [];
  let gap = false;
  for (const line of masked(text.replace(/\r\n?/g, "\n")).split("\n")) {
    const whole = clean(line).trimEnd();
    const row = whole.trimStart();
    if (!row) {
      gap = entries.length > 0;
      continue;
    }
    const indent = " ".repeat(2 + Math.min(whole.length - row.length, 12));
    for (const piece of piecesOf(row)) {
      entries.push({ rows: [...(gap ? [""] : []), indent + piece], rank: 0 });
      gap = false;
    }
  }
  return entries;
}

/** Where a link of a decision leads. A file on somebody's computer is only named: its folder is nobody else's business. */
function linkOf({ kind, title, target, lines, note }: DecisionLink): string {
  const to = kind === "web" ? webOriginPath(target) : kind === "code" ? `${target}${linesIn(lines?.from, lines?.to)}` : `a file on somebody's computer, ${/[^/\\]*$/.exec(target)?.[0]}`;
  return `${title}, ${to}${note ? ` (${behindName(title, note)})` : ""}`;
}

/** `GET /api/decisions/:id` with the `GET /api/state` of the same version: all of the decision. Who decided or proposed it is left out. */
export function decisionText(d: Omit<Decision, "raw">, state: AppState, draft: DraftInfo | null): string {
  const nameOf = namesIn(state);
  const isLine = new Set(state.relationships.map((r) => r.id));
  const wrong = d.assumptionsWrong?.length ?? 0;
  const text = (title: string, entries: readonly Entry[]): List => ({ title, entries, unit: "lines", rest: "A person can read them on the Decisions page of dP." });
  const other = (id: string): string => withName(id, state.decisions.find((x) => x.id === id)?.title);
  const impacts = d.impacts.map((item) => {
    const read = readImpact(item);
    return read ? `${read.name} ${signed(read.change)}` : item;
  });
  if (d.impactsRaw !== undefined) impacts.push(d.impactsRaw);
  return answer(
    [
      `# Decision ${d.id}`,
      d.error === undefined ? STANDS[d.status] : "dP cannot read the file of this decision, so its text is not here. A person has to put it right.",
      ...(wrong ? [`${count(wrong, "assumption")} that it rests on turned out to be wrong, so ask the person before you build on it.`] : []),
      ...about(state, draft),
    ],
    d.error !== undefined
      ? [{ title: "What is wrong with it", entries: [entry(under(d.error))], rest: "" }]
      : [
          text("In short", [
            entry([
              withName(d.id, d.title),
              ...under(
                `status: ${d.status}`,
                `kind: ${DECISION_KIND_INFO[d.kind].label}`,
                d.date && `date: ${d.date}`,
                d.appliesTo && `applies to: ${d.appliesTo}`,
                d.tags.length ? `tags: ${d.tags.join(", ")}` : "",
                impacts.length ? `expected impact: ${impacts.join(", ")}` : "",
                d.reviewBy && `look at it again by: ${d.reviewBy}`,
                d.decideBy && `decide by: ${d.decideBy}`,
                d.expires && `ends on: ${d.expires}`,
              ),
            ]),
            ...d.affects.map((id) => entry(under(`about: ${nameOf({ type: isLine.has(id) ? "relationship" : "element", id })}`))),
            ...d.supersedes.map((id) => entry(under(`replaces: ${other(id)}`))),
            ...d.supersededBy.map((id) => entry(under(`replaced by: ${other(id)}`))),
          ]),
          text("Context", written(d.context)),
          text("Decision", written(d.decision)),
          text(
            "Alternatives",
            d.alternatives.flatMap((a) => [
              entry([`- ${a.name}`]),
              ...written(a.whyNot ? `Why not: ${behindName(a.name, a.whyNot)}` : ""),
              ...a.wouldChooseIf.map((t) => entry(under(`Would be chosen if: ${t}`))),
              ...written(a.notes),
            ]),
          ),
          text("Consequences", written(d.consequences)),
          text("Compliance", written(d.compliance)),
          text(
            "Look at it again when",
            d.triggers.map((t) => entry([`- ${t.text}${t.alternative ? `; then rather: ${t.alternative}` : ""}${t.met ? " (this has happened)" : ""}`])),
          ),
          text(
            "Links",
            d.links.map((l) => entry([`- ${linkOf(l)}`])),
          ),
          text(
            "What else it says",
            d.extra.flatMap((s) => [entry([`- ${s.heading}`]), ...written(s.body)]),
          ),
        ],
  );
}

// ------------------------------------------------------------------ what is wrong

/** What of the main model is there to compare the check of a draft with. */
export interface MainCheck {
  state: AppState;
  findings: FindingsResponse;
}

const SEVERITY: readonly { severity: FindingSeverity; title: string; one: string }[] = [
  { severity: "error", title: "Problems", one: "problem" },
  { severity: "warning", title: "Warnings", one: "warning" },
  { severity: "info", title: "Suggestions", one: "suggestion" },
];

const targetKey = (t: ObjectTarget): string => (t.type === "project" ? t.type : `${t.type} ${t.id}`);
const aboutKey = (rule: string, t: ObjectTarget): string => `${rule} ${targetKey(t)}`;

/** One that stands among the errors of the model too: it is said there. */
const isModelError = (rule: string): boolean => isRuleId(rule) && ruleDef(rule).fixed !== undefined;
/** The open findings of an answer, and those of which dp says only what they are about. */
const openOf = (r: FindingsResponse): { open: Finding[]; more: NonNullable<FindingsResponse["more"]> } => ({
  open: r.findings.filter((f) => !f.acknowledged && !isModelError(f.rule)),
  more: (r.more ?? []).filter((m) => !isModelError(m.rule)),
});

/** The names of what a finding can be about. */
function namesIn(state: AppState): (t: ObjectTarget) => string {
  const elements = new Map(state.elements.map((e) => [e.id, e]));
  const lines = new Map(state.relationships.map((r) => [r.id, r]));
  const diagrams = new Map(state.diagrams.map((d) => [d.key, d.title]));
  const named = (id: string): string => elements.get(id)?.name ?? id;
  return (t) => {
    if (t.type === "project") return "the whole model";
    if (t.type === "diagram") return `diagram ${t.id}${diagrams.has(t.id) ? ` (${diagrams.get(t.id)})` : ""}`;
    const line = t.type === "relationship" ? lines.get(t.id) : undefined;
    if (line) return `relationship ${t.id} (${named(line.sourceId)} → ${named(line.destinationId)})`;
    const el = elements.get(t.id);
    return `${KIND_WORDS[el?.kind ?? ""] ?? t.type} ${t.id}${el ? ` (${el.name})` : ""}`;
  };
}

/** `GET /api/findings` with the `GET /api/state` of the same version. `main`: with a draft, the same of the main model. */
export function checkText(found: FindingsResponse, state: AppState, draft: DraftInfo | null, main: MainCheck | null): string {
  const nameOf = namesIn(state);
  const inMain = main && {
    ids: new Set(main.findings.findings.map((f) => f.id)),
    // Of these dp says only what they are about.
    more: new Set((main.findings.more ?? []).flatMap((m) => m.targets.map((t) => aboutKey(m.rule, t)))),
    about: new Set(main.findings.findings.map((f) => aboutKey(f.rule, f.target))),
    errors: new Set(main.state.loadErrors),
  };
  const isNew = (f: Finding): boolean => !inMain || !(inMain.ids.has(f.id) || inMain.more.has(aboutKey(f.rule, f.target)));

  const { open, more: moreOpen } = openOf(found);
  const shown = open.filter(isNew);
  const errors = state.loadErrors.filter((e) => !inMain?.errors.has(e));
  const more = moreOpen.flatMap(({ rule, severity, targets }) => {
    const mine = inMain ? targets.filter((t) => !inMain.more.has(aboutKey(rule, t)) && !inMain.about.has(aboutKey(rule, t))) : targets;
    return mine.length ? [{ rule, severity, targets: mine }] : [];
  });

  const list = ({ severity, title }: (typeof SEVERITY)[number]): List => ({
    title: inMain ? `${title} that are new in the draft` : title,
    entries: [
      // An empty field comes after the rest: there can be many of them.
      ...[false, true].flatMap((gap) =>
        shown
          .filter((f) => f.severity === severity && isGap(f.rule) === gap)
          .map((f) => entry([`${f.title}`, ...under(f.detail, `about: ${nameOf(f.target)}`, `rule: ${f.rule}`, ...(f.couldNotCheck ?? []).map((t) => `not looked at: ${t}`))], gap ? 1 : 0)),
      ),
      ...more.filter((m) => m.severity === severity).map((m) => entry([`${m.targets.length} more of the rule ${m.rule} (${ruleTitle(m.rule)}), about: ${firstOf(m.targets.map(targetKey))}`], 1)),
    ],
    rest: "The person can see all of them on the Findings page of dP, or with `dp check`.",
  });

  const total = (severity: FindingSeverity, of: readonly Finding[], others: typeof more): number =>
    of.filter((f) => f.severity === severity).length + others.filter((m) => m.severity === severity).reduce((n, m) => n + m.targets.length, 0);
  const counted = (of: readonly Finding[], others: typeof more, broken: number): string => {
    const parts = [...(broken ? [count(broken, "error")] : []), ...SEVERITY.flatMap(({ severity, one }) => (total(severity, of, others) ? [count(total(severity, of, others), one)] : []))];
    return parts.join(", ") || "nothing";
  };
  const acknowledged = found.findings.filter((f) => f.acknowledged).length;

  const head = [`${inMain ? "New in the draft, compared with the main model" : "Found"}: ${counted(shown, more, errors.length)}.`, ...about(state, draft)];
  if (inMain && main) {
    const all = SEVERITY.reduce((n, { severity }) => n + total(severity, open, moreOpen), state.loadErrors.length);
    const fresh = SEVERITY.reduce((n, { severity }) => n + total(severity, shown, more), errors.length);
    const old = all - fresh;
    const here = new Set(found.findings.map((f) => f.id));
    const gone = openOf(main.findings).open.filter((f) => !here.has(f.id) && !moreOpen.some((m) => m.rule === f.rule)).length;
    head.push(
      [old ? `${old} more ${old === 1 ? "was" : "were"} there before: \`check\` without \`draft\` has ${old === 1 ? "it" : "them"}.` : "", gone ? `The draft clears up ${gone} of the main model.` : ""]
        .filter(Boolean)
        .join(" "),
    );
  }
  if (acknowledged)
    head.push(
      `${count(acknowledged, "finding is", "findings are")} not listed because a person looked at ${acknowledged === 1 ? "it" : "them"} and acknowledged ${acknowledged === 1 ? "it" : "them"}.`,
    );

  return answer(head.filter(Boolean), [
    { title: inMain ? "Errors of the model that are new in the draft" : "Errors of the model", entries: errors.map((e) => entry([e])), rest: "`dp check` in a terminal prints all of them." },
    ...SEVERITY.map(list),
    {
      title: "Not checked",
      entries: found.notChecked.map(({ rules, reason }) => entry([`${rules.map(ruleTitle).join(", ")}: ${reason}`])),
      rest: "`dp check` in a terminal says it too.",
    },
  ]);
}

/** A few of many IDs, and how many more there are. */
function firstOf(all: readonly string[], most = 10): string {
  const more = all.length - most;
  return `${all.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
