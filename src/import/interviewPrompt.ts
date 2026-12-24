/**
 * What of the guided import goes into BMO's prompt for a level (COD-17, Wave 15b): the answers of the section, and the general context with the
 * files it names. Pure, plain data: it is stored beside a written handoff, so that the prompt can be built again as it was sent.
 *
 * An answer is one line: `about "c3:src/pay": asked (Is … a part of its own in …?); answer rename (Yes, under another name); name:
 * "Payments"; note "Asks the bank first"`. A folder can be called anything, so everything that is not dp's own word is a JSON string,
 * and the form says whose it is: a text after `field:` or `note` was typed by a person, a string after a field without the colon
 * (`system "el:payments"`) is the ID of something they picked, and what stands in parentheses is dp's, with no name of the repository.
 *
 * What nobody typed or decided is not sent: dp's proposals and what it saw, and every text of dp's or BMO's that a person only took
 * (`InterviewAnswer.taken`). BMO is told that it may quote what stands here as a person's words.
 *
 * Secret values are masked here, each text before it is quoted: a mask over `"password=\"abc def\""` stops at the escaped quote, leaves
 * the value and breaks the string open. The prompt is redacted once more as a whole; an answer that would not survive it stays out.
 */

import { localFileName } from "../assistant/packAttachments.js";
import { jsonText } from "../assistant/prompts.js";
import { redactText } from "../assistant/redact.js";
import type { FeedbackNote } from "../assistant/tasks.js";
import { isObj } from "../core/util.js";
import { MASK } from "../shared/secretFields.js";
import type { InterviewAnswer, InterviewCard, InterviewFileRef, InterviewSection, InterviewValue } from "../shared/types.js";
import type { LoadedInterview } from "./importStatus.js";
import { ticksIn } from "./interviewCards.js";
import { familyOf, fieldsAsked, rowCard, rowIn, standingOf, unfilledWords } from "./interviewFamilies.js";
import { openPaths } from "./openOnly.js";

export interface InterviewForPrompt {
  /** The answers, one note for each card, in the order of the cards. */
  notes: FeedbackNote[];
  /** How many more answers there are than are sent. */
  more: number;
  /** General context, the wider first. `head`: dp's own words for what it is about. */
  contexts: { head: string; text: string }[];
  /** Files of the code folder that a person named. */
  files: { code: string }[];
  /** Files on a person's computer: only the name is ever told. */
  local: { path: string; name: string }[];
  /** Why the answers cannot be read, or null. */
  problem: string | null;
  /** The candidates that people had said no to, by ID: the level is asked about without them. */
  rejected?: string[];
  /** Only of a written prompt, when its reply is read: the feedback it was given, masked. */
  feedback?: FeedbackNote[];
}

/** The most characters of answers in one prompt, dp's own words in them included. */
export const ANSWERS_MAX = 30_000;

type Rule = ReturnType<typeof openPaths>;

const own = <T>(map: Readonly<Record<string, T>> | undefined, key: string): T | undefined => (map && Object.hasOwn(map, key) ? map[key] : undefined);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const list = (ids: readonly string[]): string => ids.map(quoted).join(", ");

/** The section a request is about, as the interview calls it. */
export const interviewSection = (r: { level?: "c1" | "c2" | "c3"; container?: string }): string => (r.level === "c3" ? `c3:${r.container ?? ""}` : (r.level ?? ""));

/** `section`: `c1`, `c2` or `c3:<container ID>`. */
export function interviewForPrompt(l: LoadedInterview, section: string): InterviewForPrompt {
  const refs: InterviewFileRef[] = [];
  const contexts: InterviewForPrompt["contexts"] = [];
  for (const [id, words] of contextsOf(section)) {
    const c = own(l.file.context, id);
    if (!c) continue;
    if (c.text.trim()) contexts.push({ head: `What a person wrote about ${words}:`, text: masked(c.text) });
    refs.push(...(c.files ?? []));
  }

  const notes: FeedbackNote[] = [];
  let sent = "";
  let more = 0;
  const add = (cardId: string, said: string): boolean => {
    const [id, text] = [masked(cardId), said.replace(/\s+/g, " ")];
    const line = `- about ${jsonText(id)}: ${text}\n`;
    // Alone first: that is quick, and says the same of all but two lines that only break together.
    if (sent.length + line.length > ANSWERS_MAX || !holds(line) || !holds(sent + line)) {
      more++;
      return false;
    }
    sent += line;
    notes.push({ id, text, interview: true });
    return true;
  };
  const said = (s: string): { card: InterviewCard; answer: InterviewAnswer }[] =>
    (l.plan?.sections.find((x: InterviewSection) => x.id === s)?.cards ?? []).flatMap((card) =>
      card.answer && (card.state === "answered" || card.state === "unknown") ? [{ card, answer: card.answer }] : [],
    );
  // What step 1 asks for goes to the intake, which has a block of its own: only the note is nowhere else.
  for (const { card, answer } of said("about")) {
    const note = noteOf(answer);
    if (note === null || add(card.id, note)) refs.push(...(answer.files ?? []));
  }
  const rule = l.inputs ? openPaths(l.inputs.intake, l.inputs.ignore) : null;
  const asked = new Set(l.plan?.sections.flatMap((s) => s.cards.map((c) => c.id)));
  for (const { card, answer } of said(section)) {
    if (rule && !(isOpen(card, answer, rule) && endsOf(answer).every((end) => isThere(end, asked)))) more++;
    else if (add(card.id, answerText(card, answer))) refs.push(...(answer.files ?? []));
  }

  const files = [...new Set(refs.flatMap((f) => ("code" in f ? [f.code] : [])))].map((code) => ({ code }));
  const local = [...new Set(refs.flatMap((f) => ("code" in f ? [] : [f.local])))].map((path) => ({ path, name: localFileName(path) }));
  return { notes, more, contexts, files, local, problem: l.problem };
}

/** The sections whose general context a prompt gets, the wider first, and what each is about. */
function contextsOf(section: string): [id: string, words: string][] {
  const all: [string, string][] = [
    ["about", "the project"],
    ["c1", "C1"],
    ["c2", "C2"],
    ["c3", "C3"],
  ];
  const deep = all.findIndex(([id]) => id === section.slice(0, 2));
  return [...all.slice(0, deep + 1), ...(section.startsWith("c3:") ? [[section, `C3 of the container ${quoted(section.slice(3))}`] as [string, string]] : [])];
}

const noteOf = (a: InterviewAnswer): string | null => (a.note?.trim() && !own(a.taken, "note") ? `note ${quoted(a.note.trim())}` : null);

// ---------------------------------------------------------------- one answer as text

function answerText(card: InterviewCard, a: InterviewAnswer): string {
  const words = unfilledWords(card, a.choice);
  const out = [...(words.question ? [`asked (${words.question})`] : []), `answer ${a.choice}${words.answer ? ` (${words.answer})` : ""}`];
  // The ID of BMO's line has the names of an earlier answer, which nobody who reads this has seen.
  const [from, to] = endsOf(a);
  if (from !== undefined && to !== undefined) out.push(`from ${quoted(from)}`, `to ${quoted(to)}`);
  const choice = card.choices.find((c) => c.key === a.choice);
  for (const f of choice ? fieldsAsked(card, choice) : []) {
    const v = own(a.values, f.key);
    if (v === undefined) continue;
    if (!own(a.taken, f.key)) out.push(...valueText(f, v));
    // Taken from dp or BMO, so nobody's words; but BMO has to know the name that stands on the box, or it proposes the old one again.
    else if (a.choice === "rename" && f.key === "name" && typeof v === "string" && v) out.push(`name in use: ${quoted(v)}`);
  }
  const note = noteOf(a);
  return [...out, ...(note ? [note] : [])].join("; ");
}

const TYPED = "new:";
/** A picked thing by its ID, a typed one as typed. */
const picked = (key: string, id: string): string => (id.startsWith(TYPED) ? `${key}: ${quoted(id.slice(TYPED.length))}` : `${key} ${quoted(id)}`);

function valueText(f: ReturnType<typeof fieldsAsked>[number], v: InterviewValue): string[] {
  switch (f.kind) {
    case "text":
      return typeof v === "string" && v ? [`${f.key}: ${quoted(v)}`] : [];
    case "pick":
      return typeof v === "string" && v && v !== f.value ? [picked(f.key, v)] : [];
    case "ticks": {
      const t = ticksIn(v);
      const yes = texts(t?.yes);
      if (!t || same(yes, f.value ?? [])) return [];
      const typed = yes.filter((id) => id.startsWith(TYPED));
      const ids = yes.filter((id) => !id.startsWith(TYPED));
      return [
        ...(ids.length ? [`${f.key} ticked ${list(ids)}`] : []),
        ...(typed.length ? [`${f.key}: ${list(typed.map((id) => id.slice(TYPED.length)))}`] : []),
        ...(t.no.length ? [`${f.key} not ticked ${list(texts(t.no))}`] : []),
      ];
    }
    case "each": {
      const items = isObj(v) ? Object.entries(v).filter(([, option]) => typeof option === "string" && option !== f.value) : [];
      return items.length ? [`${f.key} ${items.map(([item, option]) => `${quoted(item)} as ${quoted(option as string)}`).join(", ")}`] : [];
    }
    case "rows": {
      const lists = new Set(f.columns.filter((c) => c.options).map((c) => c.key));
      return (Array.isArray(v) ? v : []).flatMap((row) => {
        const cells = f.columns.flatMap(({ key }) => {
          const cell = own(row as Record<string, unknown>, key);
          return typeof cell === "string" && cell ? [lists.has(key) ? picked(key, cell) : `${key}: ${quoted(cell)}`] : [];
        });
        return cells.length ? [`row ${cells.join(", ")}`] : [];
      });
    }
    case "keyCode": {
      // Its note is left out: no card asks for one, so it is BMO's, also in a list that a person changed.
      const entries = (Array.isArray(v) ? v : []).flatMap((e) => {
        const { path, name } = e as Record<string, unknown>;
        return typeof path === "string" ? [`${quoted(path)}${typeof name === "string" && name ? ` at ${quoted(name)}` : ""}`] : [];
      });
      return entries.length ? [`${f.key} ${entries.join(", ")}`] : [];
    }
  }
}

const same = (a: readonly string[], b: readonly string[]): boolean => {
  const has = new Set(b);
  return new Set(a).size === has.size && a.every((x) => has.has(x));
};

// ---------------------------------------------------------------- closed paths

/** Whether the intake leaves open every path that the ID of the card and the values of its answer name. Free text is what a person chose to say. */
function isOpen(card: InterviewCard, a: InterviewAnswer, rule: Rule): boolean {
  // `folder` for what can be either: with a scope of its own, a folder counts as open when something below it can be.
  if ([card.id, ...endsOf(a)].flatMap(pathsOf).some((p) => !rule.folder(p))) return false;
  const choice = card.choices.find((c) => c.key === a.choice);
  return (choice ? fieldsAsked(card, choice) : []).every((f) => {
    const v = own(a.values, f.key);
    if (v === undefined) return true;
    if (f.kind === "pick") return typeof v !== "string" || pathsOf(v).every(rule.folder);
    if (f.kind === "ticks") {
      const files = standingOf(card.id)?.becomes.kind === "files" && f.key === "files";
      const t = ticksIn(v);
      return [...texts(t?.yes), ...texts(t?.no)].every((id) => (files ? rule.file(id) : pathsOf(id).every(rule.folder)));
    }
    if (f.kind === "each") return !isObj(v) || Object.keys(v).every((item) => rule.folder(item));
    if (f.kind === "keyCode") return !Array.isArray(v) || v.every((e) => typeof e.path !== "string" || rule.file(e.path));
    if (f.kind === "rows")
      return (Array.isArray(v) ? v : []).every((row) =>
        Object.entries(row as Record<string, unknown>).every(([key, cell]) => {
          if (typeof cell !== "string") return true;
          if (key === "path" || key === "paths") return cell.split(",").every((p) => !p.trim() || rule.folder(p.trim()));
          return pathsOf(cell).every(rule.folder);
        }),
      );
    return true;
  });
}

/** The two ends of a line that only BMO found. */
const endsOf = (a: InterviewAnswer): string[] => (a.bmo?.kind === "line" ? [a.bmo.from, a.bmo.to] : []);

/**
 * Whether dp still asks about the thing at an end, or the ID itself names its folder, which `isOpen` judges. Else what the thing was
 * found in can be closed since, and an ID as `card:c2:<name>` has a name that came from there.
 */
function isThere(end: string, asked: ReadonlySet<string>): boolean {
  if (!end.startsWith("card:") || pathsOf(end).length) return true;
  const ref = end.slice(5);
  return asked.has(rowCard(ref) ?? ref);
}

/** The folders and files in the ID of a card or of an option (`card:<card ID>`, or the key of a row or a ticked file behind it). */
function pathsOf(id: string): string[] {
  const ref = id.replace(/^card:/, "");
  const card = rowCard(ref);
  if (card !== null) return [...pathsOf(card), ...(standingOf(card)?.becomes.kind === "files" ? [rowIn(ref)!] : [])];
  const of = familyOf(ref);
  if (!of) return [];
  const { folder, parent, root, from, to, object } = of.parts;
  // `*`: the packages of the whole repository. The ends of a line are folders at C3 only: at C2 they are keys and IDs.
  return [folder, parent, root === "*" ? undefined : root, ...(of.family.key === "c3:line" ? [from, to] : []), ...(object ? pathsOf(object) : [])].filter(
    (p): p is string => !!p && !p.startsWith("el:"),
  );
}

// ---------------------------------------------------------------- masked, and stored

const masked = (text: string): string => {
  const r = redactText(text);
  return r.failed ? MASK : r.text;
};

const STRING = String.raw`"(?:[^"\\]|\\.)*"`;
const STRINGS = new RegExp(STRING, "g");
const ONE_STRING = new RegExp(`^${STRING}$`);

/** A text of a person or the repository, masked and then quoted. */
export function quoted(text: string): string {
  const q = jsonText(masked(text));
  const r = redactText(q);
  if (!r.failed && r.text === q) return q;
  // `password=\"•••\"` loses its inner quotes in a second pass. That is as good, when it is still one string and stays as it is.
  return !r.failed && ONE_STRING.test(r.text) && redactText(r.text).text === r.text ? r.text : jsonText(MASK);
}

/** Whether redacting these lines changes nothing outside their strings, and leaves nothing for a second time. */
function holds(lines: string): boolean {
  const r = redactText(lines);
  if (r.failed) return false;
  if (r.text === lines) return true;
  const own = (s: string): string => s.replace(STRINGS, '""');
  return own(r.text) === own(lines) && redactText(r.text).text === r.text;
}

/** What is stored of it beside a written prompt. No path on a person's computer: an agent reads that folder. */
export const interviewData = (i: InterviewForPrompt): object => ({ schemaVersion: 1, ...i, local: i.local.map(({ name }) => ({ name })) });

/** `interviewData` read back, strictly. null: it is not what dp wrote. */
export function parseInterviewData(v: unknown): InterviewForPrompt | null {
  if (!isObj(v)) return null;
  const { rejected, feedback, ...always } = v;
  if (v.schemaVersion !== 1 || Object.keys(always).sort().join() !== "contexts,files,local,more,notes,problem,schemaVersion") return null;
  const items = <T>(x: unknown, keys: string, each: (o: Record<string, unknown>) => T | null): T[] | null => {
    if (!Array.isArray(x)) return null;
    const out = x.map((o) => (isObj(o) && Object.keys(o).sort().join() === keys ? each(o) : null));
    return out.includes(null) ? null : (out as T[]);
  };
  const text = (x: unknown): x is string => typeof x === "string";
  const notes = items(v.notes, "id,interview,text", (o) => (text(o.id) && text(o.text) && o.interview === true ? { id: o.id, text: o.text, interview: true as const } : null));
  const contexts = items(v.contexts, "head,text", (o) => (text(o.head) && text(o.text) ? { head: o.head, text: o.text } : null));
  const files = items(v.files, "code", (o) => (text(o.code) ? { code: o.code } : null));
  const local = items(v.local, "name", (o) => (text(o.name) ? { path: o.name, name: o.name } : null));
  if (!notes || !contexts || !files || !local || !Number.isSafeInteger(v.more) || (v.more as number) < 0 || !(v.problem === null || text(v.problem))) return null;
  const said = feedback === undefined ? [] : items(feedback, "id,text", (o) => ((o.id === null || text(o.id)) && text(o.text) ? { id: o.id, text: o.text } : null));
  if (!said || !(rejected === undefined || (Array.isArray(rejected) && rejected.every(text)))) return null;
  return { notes, more: v.more as number, contexts, files, local, problem: v.problem, ...(rejected ? { rejected } : {}), ...(feedback ? { feedback: said } : {}) };
}
