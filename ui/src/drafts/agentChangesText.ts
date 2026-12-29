/** The pure rules and words of "What the agent changed" (`AgentChanges.tsx`): the mark of a draft, the rows and where each stands, what taking one out does, and what the dialog that puts the draft back says. */
import type {
  AgentChangeRow,
  AgentChangesResponse,
  AgentChangeState,
  AgentMark,
  AgentRun,
  AppState,
  ChangeSet,
  Gone,
  GoneKind,
  ObjectChange,
  Removed,
  TakenOut,
  TakeOutResponse,
} from "../../../src/shared/types.js";
import { plural } from "../common/plural.js";
import { timeAgo } from "../common/timeAgo.js";
import { CHANGE_GROUPS, kindLabel, type ChangeGroup } from "./changeWords.js";

const dayAndTime = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const timeOnly = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { timeStyle: "short" });
const withSeconds = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
const day = (iso: string): string => new Date(iso).toDateString();

// ------------------------------------------------------------------ the mark of a draft

export const markText = (mark: AgentMark, now = Date.now()): string => `Changed by an agent, ${timeAgo(mark.at, now)}`;
/** `by` is a person, or the role that the agent acts as. */
export const markTitle = (mark: AgentMark): string => `For ${mark.by}, ${dayAndTime(mark.at)}`;

// ------------------------------------------------------------------ the runs

type UsableRun = Extract<AgentRun, { usable: true }>;

const runTimes = ({ began, last }: Pick<UsableRun, "began" | "last">): string => {
  const [from, to] = [dayAndTime(began), dayAndTime(last)];
  if (from === to) return from;
  return `${from} to ${day(began) === day(last) ? timeOnly(last) : to}`;
};

export const runHead = (run: UsableRun): string => `By an agent for ${run.by}, ${runTimes(run)}.`;

/** One entry of the picker. `at`: its place in the list, the newest first; `all`: the list. Two that began in one minute say the seconds too. */
export function runOption(run: AgentRun, at: number, all: readonly AgentRun[]): string {
  if (!run.usable) return `Cannot be used (number ${run.run})`;
  const twin = all.some((r) => r.run !== run.run && r.usable && dayAndTime(r.began) === dayAndTime(run.began));
  return `${(twin ? withSeconds : dayAndTime)(run.began)}, for ${run.by}${at === 0 ? " (the last)" : ""}`;
}

/** What happened to the draft after the run, or null for nothing. */
export function sinceWords({ changedSince, updatedSince }: Pick<AgentChangesResponse, "changedSince" | "updatedSince">): string | null {
  const what = [...(changedSince ? ["changed"] : []), ...(updatedSince ? ["updated from main"] : [])];
  return what.length ? `After that the draft was ${what.join(" and ")}.` : null;
}

/** Why there is nothing to take out, where no run can be used. */
export function noRunWords(runs: readonly AgentRun[]): string {
  const broken = runs.find((r) => !r.usable);
  return broken ? `${broken.problem} So nothing can be taken out here.` : "What the agent changed is not kept on this computer, or not any more, so nothing can be taken out here.";
}
export const STILL_LISTED = "With Show changes on, the list of changes still shows everything that this draft changes compared with main.";

// ------------------------------------------------------------------ the rows

export interface AgentRow {
  /** Names the change for the server. */
  key: string;
  state: AgentChangeState;
  change: ObjectChange;
}

/** The changes of a run in the order of the change list, each with its key and where it stands. Two notes with one ID (on two diagrams) are told apart by their order, which is the same in both. */
export function agentGroups({ changes, rows }: Pick<AgentChangesResponse, "changes" | "rows">): { group: ChangeGroup; rows: AgentRow[] }[] {
  if (!changes) return [];
  const left = new Map<string, AgentChangeRow[]>();
  for (const r of rows) left.set(`${r.type}:${r.id}`, [...(left.get(`${r.type}:${r.id}`) ?? []), r]);
  return CHANGE_GROUPS.map((group) => ({
    group,
    rows: (changes satisfies ChangeSet)[group].flatMap((change): AgentRow[] => {
      const r = left.get(`${change.type}:${change.id}`)?.shift();
      return r ? [{ key: r.key, state: r.state, change }] : [];
    }),
  })).filter((g) => g.rows.length > 0);
}

/** Whether the draft has the object now; null where the page does not know. */
export function inDraft(change: Pick<ObjectChange, "type" | "id">, state: Pick<AppState, "elements" | "relationships" | "flows" | "decisions">): boolean | null {
  switch (change.type) {
    case "element":
      return state.elements.some((e) => e.id === change.id);
    case "relationship":
      return state.relationships.some((r) => r.id === change.id);
    case "flow":
      return state.flows.some((f) => f.key === change.id);
    case "decision":
      return state.decisions.some((d) => d.id === change.id);
    default:
      return null;
  }
}

const isRemoval = (row: AgentRow): boolean => row.change.change === "removed";

/** Where a row stands, in words; null while it is as the agent left it. `there`: see `inDraft`. */
export function stateWords(row: AgentRow, there: boolean | null): string | null {
  switch (row.state) {
    case "there":
      return null;
    case "out":
      return isRemoval(row) ? "Brought back." : "Taken out.";
    case "main":
      return "Cannot be taken out here: the draft was updated from main since, and main has the same change, or something else under this ID.";
    case "since":
      if (isRemoval(row)) return "Cannot be brought back: there is something new under the same ID.";
      return there === false ? "Removed since." : "Changed again since.";
  }
}

/** Whether the row has a button to take it out, or to bring it back. */
export const canTake = (row: AgentRow, there: boolean | null): boolean => row.state === "there" || (row.state === "since" && !isRemoval(row) && there !== false);

export const takeVerb = (row: AgentRow): "Take out" | "Bring back" => (isRemoval(row) ? "Bring back" : "Take out");

/** What is read out when a person goes from one change to the next. */
export const rowWords = (row: AgentRow): string => `${row.change.name}, ${kindLabel(row.change).toLowerCase()}, ${row.change.change}`;

/** The key of the change before (-1) or after (1) `current`; with none chosen the first. Null at the ends. */
export function stepTo(keys: readonly string[], current: string | null, by: 1 | -1): string | null {
  const at = current === null ? -1 : keys.indexOf(current);
  if (at < 0) return by === 1 ? (keys[0] ?? null) : null;
  return keys[at + by] ?? null;
}

// ------------------------------------------------------------------ what taking one out does

/** Of which kinds the lines about a changed object itself are. */
const OWN: Readonly<Record<ObjectChange["type"], readonly GoneKind[]>> = {
  element: ["element", "part"],
  relationship: ["relationship", "part", "stage"],
  flow: ["flow", "part"],
  decision: ["decision"],
  setting: ["setting", "part"],
  sticky: ["sticky", "part"],
  acknowledgement: ["acknowledgement"],
  mark: ["mark"],
};

const COUNTED: readonly [GoneKind, string, string?][] = [
  ["relationship", "line"],
  ["element", "box", "boxes"],
  ["flow", "flow"],
  ["sticky", "sticky note"],
  ["decision", "decision"],
  ["acknowledgement", "acknowledgement"],
  ["mark", "contract check"],
  ["setting", "setting"],
];

const joined = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** "2 lines and 1 box"; with more than the server lists, only how many. */
const counted = (lines: readonly Gone[], leftOut: number): string =>
  leftOut > 0
    ? `${lines.length + leftOut} other things`
    : joined(
        COUNTED.flatMap(([kind, one, many]) => {
          const n = lines.filter((l) => l.kind === kind).length;
          return n ? [plural(n, one, many)] : [];
        }),
      );

/** What taking out one change does beside the change itself: lines to read, a list for each. */
export interface TakeEffects {
  /** Anything at all: then the person is asked once more. */
  any: boolean;
  /** Nothing would be undone: `stays` says why. */
  nothing: boolean;
  goes: string[];
  goesMore: number;
  comes: string[];
  comesMore: number;
  /** What stays and is changed by it, or loses what it was about. */
  changes: string[];
  stays: string[];
  /** The object was changed after the agent added it, and goes with that. */
  sinceToo: boolean;
  /** What the button says that does it. */
  confirm: string;
}

export function takeEffects(row: AgentRow, take: TakenOut): TakeEffects {
  const { change } = row;
  const others = take.changed.filter((c) => !(c.type === change.type && c.id === change.id));
  const stillThere = new Set(take.changed.map((c) => `${c.type}:${c.id}`));
  const own = (g: Gone) => g.id === change.id && OWN[change.type].includes(g.kind);
  /** The lines about whole things, and those about things that are still there. */
  const sorted = ({ lines }: Removed): [Gone[], Gone[]] => {
    const [whole, still]: [Gone[], Gone[]] = [[], []];
    for (const g of lines) {
      if (own(g)) continue;
      const stays = g.kind === "part" || g.kind === "stage" || g.kind === "decision" || stillThere.has(`${g.kind}:${g.id}`);
      (stays ? still : whole).push(g);
    }
    return [whole, still];
  };
  const [goes, lose] = sorted(take.gone);
  const [comes, get] = sorted(take.back);
  const told = new Set([...lose, ...get].map((g) => g.id));
  const changes = [...lose, ...get].map((g) => g.line).concat(others.filter((o) => !told.has(o.id)).map((o) => o.name));
  const stays = take.left.map((l) => (l.key === row.key ? l.why : `${l.name}: ${l.why}`));
  const sinceToo = row.state === "since" && change.change === "added";

  const verb = takeVerb(row);
  const [goesWords, comesWords] = [counted(goes, take.gone.leftOut), counted(comes, take.back.leftOut)];
  const [withIt, against] = isRemoval(row) ? [comesWords, goesWords && `take out ${goesWords}`] : [goesWords, comesWords && `bring back ${comesWords}`];
  const and = [...(against ? [against] : []), ...(others.length ? [`change ${plural(others.length, "other thing")}`] : [])];
  const tail = `${withIt ? `, with ${withIt}` : ""}${and.length ? `, and ${and.join(" and ")}` : ""}`;
  return {
    any: goes.length + comes.length + changes.length + stays.length + take.gone.leftOut + take.back.leftOut > 0 || sinceToo,
    nothing: take.taken.length === 0,
    goes: goes.map((g) => g.line),
    goesMore: take.gone.leftOut,
    comes: comes.map((g) => g.line),
    comesMore: take.back.leftOut,
    changes,
    stays,
    sinceToo,
    confirm: `${verb}${tail || " all the same"}`,
  };
}

/** Whether what a person agreed to is what would be done now. */
export const sameTake = (a: TakenOut, b: TakenOut): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The IDs that are not in the draft any more after it: a panel about one of them closes. */
export const idsGone = (take: TakenOut): Set<string> => new Set(take.gone.lines.filter((g) => g.kind === "element" || g.kind === "relationship").map((g) => g.id));

/** What is said afterwards, a sentence or a reason on each line. */
export function takenWords(row: AgentRow, done: Pick<TakeOutResponse, "left">): string[] {
  const { name } = row.change;
  return [
    isRemoval(row) ? `Brought back: ${name}. Undo takes it out again.` : `Taken out: ${name}. Undo puts it back.`,
    ...done.left.map((l) => (l.key === row.key ? `Not all of it. ${l.why}` : `${l.name}: ${l.why}`)),
  ];
}

export const STALE_WORDS = "The draft changed meanwhile, so nothing was done. The list shows it as it is now: look at it, then press again.";

// ------------------------------------------------------------------ putting the draft back

export interface PutBackWords {
  /** Where the draft goes, and what that takes away of the agent's. */
  about: string[];
  /** What it takes away beside the agent's changes. */
  also: string | null;
  after: string[];
}

export function putBackWords(run: UsableRun, rows: readonly AgentRow[], since: Pick<AgentChangesResponse, "changedSince" | "updatedSince">, plannedFiles: number): PutBackWords {
  const still = rows.filter((r) => r.state !== "out").length;
  const agents =
    still === 0
      ? "What the agent changed is taken out already."
      : still === rows.length
        ? `This takes away the agent's ${plural(still, "change")}.`
        : `This takes away the ${plural(still, "change")} of the agent that ${still === 1 ? "is" : "are"} still in it.`;
  const also = [...(since.changedSince ? ["everything else that was changed in the draft since, whoever changed it"] : []), ...(since.updatedSince ? ["the update from main"] : [])];
  return {
    about: [`The draft goes back to how it was before the agent began, on ${dayAndTime(run.began)}.`, agents],
    also: also.length ? `It also takes away ${also.join(", and ")}.` : null,
    after: [
      ...(plannedFiles ? [`The ${plural(plannedFiles, "planned code edit")} ${plannedFiles === 1 ? "stays" : "stay"}.`] : []),
      ...(run.made && !plannedFiles ? ["The agent made this draft, so it is empty then. You can discard it."] : []),
      "Undo brings it all back.",
    ],
  };
}

export const putBackNotice = (made: boolean): string =>
  `The draft is as it was before the agent began. Undo brings back what was taken away.${made ? " The draft is empty now: discard it if you do not need it." : ""}`;
