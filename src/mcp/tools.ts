/**
 * The tools of `dp mcp` (Wave 36, PRO-12): what each asks dp, and what it makes of the answers. No protocol in here (serve.ts), no rule about
 * who may see what (desk.ts and dp's routes), and no wording (texts.ts, answers.ts). A tool gives the text of its answer, or throws a `Refused`.
 */

import { ONE_LINE_BAD, UNSEEN } from "../core/util.js";
import type { AppState, BatchAnswer, ChangesResponse, DraftInfo, FindKind } from "../shared/types.js";
import { checkText, decisionText, draftNames, draftsText, newestFirst, planText, proposedText, searchText, type PlannedDecision } from "./answers.js";
import { NoAnswer, Refused, type Desk, type Seat } from "./desk.js";
import * as texts from "./texts.js";

/** What every tool can be given: the project of a hub, and which version. */
interface About {
  project?: string | undefined;
  /** The ID of a draft or its title, as a person says it. */
  draft?: string | undefined;
}

/** What is searched when nobody says which kinds: all but dp's own help. */
const FIND_DEFAULT = ["element", "relationship", "sticky", "decision", "comment", "role", "reference"] as const satisfies readonly FindKind[];
/** The most drafts whose changes are counted for the list: each has to be compared with what it was started from. */
const COUNTED = 20;

/** Whether an ID can go into a header, which says what version is asked about. dp makes no other, but a folder made by hand can have any name. */
const isPlainId = (id: string): boolean => /^[\x21-\x7e]+$/.test(id);

/** The draft that is meant: by its ID, by its title, or by the title in other letter case when only one has it. */
export function draftIn(state: AppState, said: string): DraftInfo {
  const drafts = state.drafts;
  const title = said.trim();
  const named = [(d: DraftInfo) => d.id === said, (d: DraftInfo) => d.title.trim() === title, (d: DraftInfo) => d.title.trim().toLowerCase() === title.toLowerCase()]
    .map((is) => drafts.filter(is))
    .find((found) => found.length);
  const [draft, ...others] = named ?? [];
  if (!draft) throw new Refused(drafts.length ? [texts.NO_SUCH_DRAFT, texts.THESE_DRAFTS, draftNames(drafts)].join("\n\n") : `${texts.NO_SUCH_DRAFT} ${texts.NO_DRAFTS}`);
  if (others.length) throw new Refused([texts.SEVERAL_DRAFTS, draftNames([draft, ...others])].join("\n\n"));
  if (!isPlainId(draft.id)) throw new Refused(texts.ODD_DRAFT_ID);
  return draft;
}

/** The version that a tool is asked about: the main model, and with `draft` that draft too. */
async function versionOf(seat: Seat, said: string | undefined): Promise<{ main: AppState; draft: DraftInfo | null; shown: AppState }> {
  const main = await seat.ask("GET /api/state");
  if (said === undefined) return { main, draft: null, shown: main };
  const draft = draftIn(main, said);
  return { main, draft, shown: await seat.ask("GET /api/state", { draft: draft.id }) };
}

export async function search(desk: Desk, asked: About & { query: string; kinds?: readonly FindKind[] | undefined; limit?: number | undefined }, signal?: AbortSignal): Promise<string> {
  const seat = desk.seat(asked.project, signal);
  const { draft, shown } = await versionOf(seat, asked.draft);
  const kinds = asked.kinds?.length ? asked.kinds : FIND_DEFAULT;
  const query = { q: asked.query, kinds: kinds.join(","), limit: asked.limit === undefined ? undefined : String(asked.limit) };
  return searchText(await seat.ask("GET /api/find", { query, draft: draft?.id }), shown, draft);
}

/** The number of a decision as `search` shows it, with the word before it or without. */
const DECISION = /^(?:decision\s+)?(\d{4})$/i;

/**
 * The number of the decision that `id` means in this version, or null. The number alone can also be the ID of a part, a relationship or a diagram:
 * that one goes first, and `decision 0007` still means the decision. A decision goes before a part that only has the number as its name.
 */
export function decisionIn(state: AppState, id: string): string | null {
  const said = id.trim();
  const number = DECISION.exec(said)?.[1];
  if (number === undefined || state.elements.some((e) => e.id === said) || state.relationships.some((r) => r.id === said) || state.diagrams.some((d) => d.key === said)) return null;
  return said !== number || state.decisions.some((d) => d.id === number) ? number : null;
}

export async function getContext(desk: Desk, asked: About & { id?: string | undefined; file?: string | undefined }, signal?: AbortSignal): Promise<string> {
  if (asked.id !== undefined && asked.file !== undefined) throw new Refused(texts.ID_OR_FILE);
  const seat = desk.seat(asked.project, signal);
  try {
    return await contextOf(seat, asked);
  } catch (e) {
    // Where the whole model is gone, `search` finds nothing either.
    throw e instanceof NoAnswer && e.status === 404 && e.said !== null && seat.hasModel ? new NoAnswer(e.status, e.said, texts.NOT_FOUND) : e;
  }
}

async function contextOf(seat: Seat, asked: About & { id?: string | undefined; file?: string | undefined }): Promise<string> {
  const { id, file } = asked;
  if (id !== undefined && DECISION.test(id.trim())) {
    const { draft, shown } = await versionOf(seat, asked.draft);
    const number = decisionIn(shown, id);
    if (number !== null) return decisionText(await seat.ask("GET /api/decisions/:id", { id: number, draft: draft?.id }), shown, draft);
  }
  const draft = asked.draft === undefined ? null : draftIn(await seat.ask("GET /api/state"), asked.draft);
  return seat.context({ query: id === undefined ? { file } : { target: id, for: "agent" }, draft: draft?.id });
}

/** The decisions that a draft adds, changes or takes out: they are no step of its plan, and they say why it is planned. */
async function decisionsOf(seat: Seat, draft: DraftInfo): Promise<PlannedDecision[]> {
  const { decisions } = await seat.ask("GET /api/changes", { draft: draft.id, compare: "base" });
  if (!decisions.length) return [];
  const there = new Map((await seat.ask("GET /api/state", { draft: draft.id })).decisions.map((d) => [d.id, d]));
  return decisions.map(({ id, name, change }) => {
    const now = there.get(id);
    return { id, title: now?.title ?? name.slice(id.length).trim(), change, status: now?.status ?? null };
  });
}

export async function getPlan(desk: Desk, asked: About, signal?: AbortSignal): Promise<string> {
  const seat = desk.seat(asked.project, signal);
  const state = await seat.ask("GET /api/state");
  if (asked.draft !== undefined) {
    const draft = draftIn(state, asked.draft);
    const plan = await seat.ask("GET /api/drafts/:id/plan", { id: draft.id, query: { against: "disk" } });
    return planText(plan, state, draft, await decisionsOf(seat, draft));
  }
  const counts = new Map<string, ChangesResponse["summary"]>();
  for (const { id } of newestFirst(state.drafts)
    .filter((d) => isPlainId(d.id))
    .slice(0, COUNTED)) {
    try {
      counts.set(id, (await seat.ask("GET /api/changes", { draft: id, compare: "base" })).summary);
    } catch (e) {
      // A draft that dp cannot read is in the list without its numbers.
      if (!(e instanceof Refused)) throw e;
    }
  }
  return state.drafts.length ? draftsText(state, counts) : texts.NO_DRAFTS;
}

export async function check(desk: Desk, asked: About, signal?: AbortSignal): Promise<string> {
  const seat = desk.seat(asked.project, signal);
  const { main, draft, shown } = await versionOf(seat, asked.draft);
  const found = await seat.ask("GET /api/findings", { draft: draft?.id });
  return checkText(found, shown, draft, draft && { state: main, findings: await seat.ask("GET /api/findings") });
}

// ------------------------------------------------------------------ proposing a change

export interface Proposal {
  project?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  draft?: string | undefined;
  version?: string | undefined;
  /** As it was sent: `parseBatch` reads it. */
  operations?: unknown;
}

/** Whether a text has a character that a person who reads it would not see. */
const isOdd = (text: string): boolean => [ONE_LINE_BAD, UNSEEN].some((bad) => text.search(bad) >= 0);

/** More than any list of changes has: a field of an entry of a list in `set` is the sixth. */
const DEPTH_MAX = 20;
/** Whether there are more than `most` lists and objects in each other. It looks no further down than that: what an app sends can lie so deep that a walk to its end, as sending it on is, has no room. */
const isDeeper = (value: unknown, most: number): boolean => typeof value === "object" && value !== null && (most === 0 || Object.values(value).some((v) => isDeeper(v, most - 1)));

/** Where the changes go: into a new draft, or into one that is there, as it was read. */
function goesTo({ title, description, draft, version }: Proposal): { title: string; description: string } | { draft: string; version: string } {
  // What is sent empty is not meant: some apps send every input.
  const [name, why = "", into, at] = [title, description, draft, version].map((x) => x?.trim());
  if ((name || why) && (into || at)) throw new Refused(texts.NOT_BOTH);
  if (name) {
    if (isOdd(name)) throw new Refused(texts.oddText("title"));
    if (isOdd(why.replace(/\r\n?|[\n\t]/g, " "))) throw new Refused(texts.oddText("description"));
    return { title: name, description: why };
  }
  if (!into) throw new Refused(texts.NEW_OR_THERE);
  if (!at) throw new Refused(texts.NEEDS_VERSION);
  return { draft: into, version: at };
}

/** Why dp did not make a change, so that the agent can put its list right or tell the person. */
const whyNot = ({ status, said }: NoAnswer): Refused =>
  said === null ? new Refused(texts.MAY_BE_THERE) : new NoAnswer(status, said, status === 403 ? texts.MAY_NOT : status === 409 ? texts.MOVED_ON : texts.NOT_TAKEN);

export async function proposeDraft(desk: Desk, asked: Proposal, signal?: AbortSignal): Promise<string> {
  const seat = desk.seat(asked.project, signal);
  if (desk.onlyReads) throw new Refused(texts.onlyReads(desk.asRole));
  const to = goesTo(asked);
  const { operations } = asked;
  if (operations === undefined) throw new Refused(texts.NO_OPERATIONS);
  if (isDeeper(operations, DEPTH_MAX)) throw new Refused(texts.TOO_DEEP);
  const state = await seat.ask("GET /api/state");
  // The route refuses it too, and does not know what an agent can do then.
  if ("title" in to && state.drafts.some((d) => d.title === to.title)) throw new Refused(texts.TITLE_TAKEN);

  const send = async (): Promise<{ draft: { id: string; title: string }; done: BatchAnswer }> => {
    if ("title" in to) {
      const done = await seat.write("POST /api/drafts", { ...to, operations });
      return { draft: { id: done.id, title: to.title }, done };
    }
    const draft = draftIn(state, to.draft);
    return { draft, done: await seat.write("POST /api/edits", { operations, version: to.version }, { draft: draft.id }) };
  };
  const { draft, done } = await send().catch((e: unknown) => {
    throw e instanceof NoAnswer ? whyNot(e) : e;
  });
  try {
    return proposedText(done, state, draft, "title" in to);
  } catch (e) {
    // The change is made, so nothing may read as if it was not: the agent would send it again.
    desk.report(e);
    return texts.madeUnseen(done.version);
  }
}
