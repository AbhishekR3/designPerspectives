/**
 * The rules and the words of the characteristics table (MOD-14, Wave 9): needed and current stars, the gap, what a decision expects,
 * how rows are ordered and compared, the hints, the vitality figures, and the table as CSV and Markdown. One place, so the page, the
 * element panel, the overlay, `dp diff`, BMO and the static export say the same.
 *
 * The stars are a person's. Everything here is computed from them, and nothing here sets one.
 *
 * Pure: no Node and no DOM imports. src/core/characteristics.ts builds the answer of `GET /api/characteristics` with it.
 */

import { toCsv, type CsvCell } from "./csv.js";
import type { MetricFigureId } from "./metricFigures.js";
import { instabilityText } from "./metricFigures.js";
import { markdownCell, withoutLineBreaks } from "./text.js";
import type { CharacteristicBefore, CharacteristicDecision, CharacteristicDef, CharacteristicRow, MetricRow, Rating } from "./types.js";

// ------------------------------------------------------------------ stars and the gap

export const STARS_MIN = 1;
export const STARS_MAX = 5;
export const STARS_STEP = 0.25;

/** A stored value that counts as stars: a finite number of at least 1 (anything else reads as not set). */
export const isStars = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= STARS_MIN;

/** Needed minus current: above 0, that many stars short. null when one of them is missing. */
export const gapOf = (rating: unknown, target: unknown): number | null => (isStars(rating) && isStars(target) ? Math.round((target - rating) * 100) / 100 : null);

/** The needed stars that count for a part, and whether they are its system's: only a container without its own shows its system's. */
export function neededFor(name: string, own: readonly Rating[], system: readonly Rating[] | null): { target: number; inherited: boolean } | null {
  const mine = own.find((r) => r.name === name)?.target;
  if (isStars(mine)) return { target: mine, inherited: false };
  const theirs = system?.find((r) => r.name === name)?.target;
  return isStars(theirs) ? { target: theirs, inherited: true } : null;
}

export const FROM_SYSTEM = "from the system";

/** The gap in words, so that nobody has to know which way it is counted: "2 short", "met", "0.5 over"; "" when there is none. */
export const gapText = (gap: number | null): string => (gap === null ? "" : gap === 0 ? "met" : gap > 0 ? `${gap} short` : `${-gap} over`);

/** Why a row has no gap. */
export const noGapText = (rating: unknown, target: unknown): string => (!isStars(target) ? "Nothing needed" : !isStars(rating) ? "Not rated" : "");

export const GAP_FORMULA = "Gap = needed stars − current stars. Above 0, the part is that many stars short.";

/** How the overlay `@gap:<name>` sorts the gaps. A key is in filters that people have saved, so never change one. */
export const GAP_BANDS = [
  { key: "met", label: "Met or above", upTo: 0 },
  { key: "short-1", label: "Short by up to 1", upTo: 1 },
  { key: "short-2", label: "Short by up to 2", upTo: 2 },
  { key: "short-more", label: "Short by more than 2", upTo: Infinity },
] as const;
export type GapBandKey = (typeof GAP_BANDS)[number]["key"];
export const gapBand = (gap: number | null): GapBandKey | null => (gap === null ? null : GAP_BANDS.find((b) => gap <= b.upTo)!.key);

/** How overlays and lenses name the two readings of a characteristic. */
export const CHAR_OVERLAY = "@char:";
export const GAP_OVERLAY = "@gap:";

/** The characteristic an overlay name is about, or null for any other overlay. */
export function overlayCharacteristic(overlay: string | null | undefined): { prefix: typeof CHAR_OVERLAY | typeof GAP_OVERLAY; name: string } | null {
  for (const prefix of [CHAR_OVERLAY, GAP_OVERLAY] as const) if (overlay?.startsWith(prefix)) return { prefix, name: overlay.slice(prefix.length) };
  return null;
}

// ------------------------------------------------------------------ the list of characteristics

export const QUALITY = "quality";
export const isQuality = (def: Pick<CharacteristicDef, "category"> | undefined): boolean => def?.category === QUALITY;

/** The most entries the list can be given, and the longest `name`, `category` and `measure` of one, in characters. */
export const LIST_MAX = 200;
export const NAME_MAX = 80;
export const CATEGORY_MAX = 40;
export const MEASURE_MAX = 500;

/** From how many driving characteristics on the rule `structure/many-driving` finds a part; a project can set another number. */
export const MANY_DRIVING = 8;

/**
 * The order of the rows of one part: driving ones first, then the order of the project's list, names that are not in the list after
 * those; the Qualities are a group of their own at the end, in the same order. For many parts, `rowOrder` reads the list once.
 */
export function rowOrder(defs: readonly CharacteristicDef[]): <T extends { name: string; driving?: boolean }>(rows: readonly T[]) => T[] {
  const at = new Map(defs.map((d, i) => [d.name, { i, quality: isQuality(d) }]));
  const key = (r: { name: string; driving?: boolean }): [number, number, number] => {
    const def = at.get(r.name);
    return [def?.quality ? 1 : 0, r.driving ? 0 : 1, def?.i ?? defs.length];
  };
  return (rows) =>
    rows
      .map((row, i) => ({ row, i, k: key(row) }))
      .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || a.i - b.i)
      .map((x) => x.row);
}
export const tableOrder = <T extends { name: string; driving?: boolean }>(rows: readonly T[], defs: readonly CharacteristicDef[]): T[] => rowOrder(defs)(rows);

/** The order of the whole model: the biggest gap first, then what is needed and not rated, then the rest; equal ones stay in the order given. */
export function byGap<T extends Pick<CharacteristicRow, "gap" | "rating" | "target">>(rows: readonly T[]): T[] {
  const key = (r: T): number => (r.gap !== null ? r.gap : isStars(r.target) ? -100 : -200);
  return rows
    .map((row, i) => ({ row, i, k: key(row) }))
    .sort((a, b) => b.k - a.k || a.i - b.i)
    .map((x) => x.row);
}

// ------------------------------------------------------------------ the expected impact of a decision

export const IMPACT_MAX = 4;

/** The two halves of an item, split at the last colon (a name may hold one); null when it has none or a half is empty. */
export function impactHalves(item: string): { name: string; value: string; at: number } | null {
  const at = item.lastIndexOf(":");
  const name = item.slice(0, Math.max(0, at)).trim();
  const value = item.slice(at + 1).trim();
  return at > 0 && name && value ? { name, value, at } : null;
}

/** Whether a number can be an expected change: -4 to 4 in steps of 0.25, and not 0. */
export const isImpact = (n: number): boolean => Number.isFinite(n) && n !== 0 && Math.abs(n) <= IMPACT_MAX && Number.isInteger(n / STARS_STEP);

/** One item of `impacts:` (`Scalability:+1`); null when it cannot be read. A minus may be the hyphen or the minus sign. */
export function readImpact(item: string): { name: string; change: number } | null {
  const h = impactHalves(item);
  if (!h || !/^[+\-\u2212]?\d{1,3}(\.\d{1,4})?$/.test(h.value)) return null;
  const change = Number(h.value.replace("\u2212", "-"));
  return isImpact(change) ? { name: h.name, change } : null;
}

/** "+1", "-0.5": a change with its sign, as it is stored and shown. */
export const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));
export const impactItem = (name: string, change: number): string => `${name}:${signed(change)}`;

/** The name of the list that a written name stands for: the same one, else the only one that differs just by case; null when there is none or more. Reads the list once. */
export function nameFinder(names: Iterable<string>): (name: string) => string | null {
  const all = new Set(names);
  // null: more than one name reads so.
  const byCase = new Map<string, string | null>();
  for (const n of all) byCase.set(n.toLowerCase(), byCase.has(n.toLowerCase()) ? null : n);
  return (name) => (all.has(name) ? name : (byCase.get(name.toLowerCase()) ?? null));
}
/** `nameFinder` for one name. */
export const listedName = (names: Iterable<string>, name: string): string | null => nameFinder(names)(name);

/**
 * The items after a rename in the list of characteristics: `renames` from old to new names, all at once (two names can be swapped),
 * `names` the list as it was. The number stays as written, and so does an item that names nothing renamed. The same array when nothing changed.
 */
export function renamedImpacts(items: string[], renames: ReadonlyMap<string, string>, names: readonly string[]): string[] {
  let changed = false;
  const listed = nameFinder(names);
  const out = items.map((item) => {
    const h = impactHalves(item);
    const old = h && listed(h.name);
    const next = old && renames.get(old);
    if (!h || !next || next === h.name) return item;
    changed = true;
    return `${next}${item.slice(h.at)}`;
  });
  return changed ? out : items;
}

/** "0007 +1", with its sign: a decision's expected change beside a row. */
export const expectedText = (d: { id: string; change: number }): string => `${d.id} ${signed(d.change)}`;

/** The decisions of an answer by their file, which is how the rows name them: a number can be on two files. */
export const decisionsByFile = <T extends Pick<CharacteristicDecision, "file">>(decisions: readonly T[]): Map<string, T> => new Map(decisions.map((d) => [d.file, d]));

/** The sum of what the decisions of a row still expect (`expected`); null when none does. `decisions`: from `decisionsByFile`. */
export function expectedChange(row: Pick<CharacteristicRow, "decisions">, decisions: ReadonlyMap<string, Pick<CharacteristicDecision, "expected">>): number | null {
  const open = row.decisions.filter((d) => decisions.get(d.file)?.expected);
  return open.length ? Math.round(open.reduce((n, d) => n + d.change, 0) * 100) / 100 : null;
}

// ------------------------------------------------------------------ comparing two versions

export type RowChange = "up" | "down" | "other";
export const CHANGE_MARK: Readonly<Record<RowChange, string>> = { up: "▲", down: "▼", other: "●" };

/** What became of a row: its current stars rose or fell, or something else in it is another one; null when nothing is. */
export function rowChange(row: Pick<CharacteristicRow, "rating" | "was">): RowChange | null {
  if (row.was === undefined) return null;
  const before = row.was?.rating;
  if (isStars(before) && isStars(row.rating) && before !== row.rating) return row.rating > before ? "up" : "down";
  return "other";
}

/** By how many current stars a row changed; null when it was not rated in both versions, or did not change. */
export function starsMoved(row: Pick<CharacteristicRow, "rating" | "was">): number | null {
  const before = row.was?.rating;
  return isStars(before) && isStars(row.rating) && before !== row.rating ? Math.round((row.rating - before) * 100) / 100 : null;
}

/** "▲1", "▼0.5", "●"; "" when nothing changed. */
export function changeMark(row: Pick<CharacteristicRow, "rating" | "was">): string {
  const change = rowChange(row);
  return change ? `${CHANGE_MARK[change]}${change === "other" ? "" : Math.abs(starsMoved(row)!)}` : "";
}

const stars = (v: number | undefined): string => (isStars(v) ? String(v) : "none");

/** What the change of a row is, in words a screen reader can say: "current was 3; needed was none"; "new" for a row the other version has not. */
export function changeWords(row: Pick<CharacteristicRow, "rating" | "target" | "driving" | "note" | "was">): string {
  if (row.was === undefined) return "";
  const was: CharacteristicBefore | null = row.was;
  if (!was) return "new";
  const out: string[] = [];
  if (was.rating !== row.rating) out.push(`current was ${stars(was.rating)}`);
  if (was.target !== row.target) out.push(`needed was ${stars(was.target)}`);
  if (!!was.driving !== !!row.driving) out.push(was.driving ? "was driving" : "was not driving");
  if ((was.note ?? "") !== (row.note ?? "")) out.push(was.note ? "the reason was another one" : "had no reason");
  return out.join("; ");
}

/** The line above a comparison: "Scalability ▲1, Simplicity ▼1" for one part, counts for several; "" when no current stars moved. `spoken`: "Scalability up 1". */
export function movedText(rows: readonly (Pick<CharacteristicRow, "name" | "rating" | "was"> & { part: string })[], spoken = false): string {
  const moved = rows.filter((r) => starsMoved(r) !== null);
  if (!moved.length) return "";
  const parts = new Set(moved.map((r) => r.part));
  if (new Set(rows.map((r) => r.part)).size === 1) return moved.map((r) => `${r.name} ${spoken ? `${rowChange(r)} ${Math.abs(starsMoved(r)!)}` : changeMark(r)}`).join(", ");
  const up = moved.filter((r) => rowChange(r) === "up").length;
  return `${up} ${spoken ? "up" : CHANGE_MARK.up}, ${moved.length - up} ${spoken ? "down" : CHANGE_MARK.down} in ${parts.size} ${parts.size === 1 ? "part" : "parts"}`;
}

// ------------------------------------------------------------------ ratings in words, for diffs and prompts

/** The rows without who set them and when: what a diff, a prompt and an export of the table may hold. */
export const withoutPerson = (rows: readonly Rating[]): Rating[] => rows.map(({ by: _by, date: _date, ...rest }) => rest);

export const SAME_STARS = "the same stars, set again";

/** What differs in the rows is nothing dp has a word for: a key of a newer dp, or a second row of the same name. */
export const OTHER_DETAILS = "other details changed";

/** One row in words, on one line: `Scalability 3, needs 4.5, driving ("Stateless")`. */
export function ratingText(r: Rating): string {
  const parts = [r.rating === undefined ? "not rated" : String(r.rating)];
  if (r.target !== undefined) parts.push(`needs ${r.target}`);
  if (r.driving) parts.push("driving");
  return withoutLineBreaks(`${r.name} ${parts.join(", ")}${r.note ? ` ("${r.note}")` : ""}`);
}

/** Two versions of a part's rows that are not the same, in words: only the rows that differ, "none" for a side that has none of them. */
export function ratingsChangeText(before: unknown, after: unknown): { before: string; after: string } {
  const read = (v: unknown): Map<string, string> => {
    const rows = Array.isArray(v) ? v.filter((x): x is Rating => typeof x === "object" && x !== null && typeof (x as Rating).name === "string") : [];
    return new Map(withoutPerson(rows).map((r) => [r.name, ratingText(r)]));
  };
  const a = read(before);
  const b = read(after);
  const words = (side: Map<string, string>, other: Map<string, string>): string => [...side].flatMap(([name, text]) => (other.get(name) === text ? [] : [text])).join("; ") || "none";
  const [was, is] = [words(a, b), words(b, a)];
  return was === "none" && is === "none" ? { before: "", after: OTHER_DETAILS } : { before: was, after: is };
}

/** Who last changed the stars of a row, and when. Shown only where a person asked for the details of the row (MOD-14). */
export const setByText = (r: Pick<Rating, "by" | "date">): string =>
  typeof r.by === "string" && r.by ? `Last changed by ${r.by}${typeof r.date === "string" && r.date ? ` on ${r.date}` : ""}` : "Who set it is not recorded";

// ------------------------------------------------------------------ hints from the coupling figures

export interface CharacteristicHint {
  figure: MetricFigureId;
  text: string;
}

/**
 * Which coupling figures say something about which characteristic: our own reading of what coupling and cycles do to a part, a hint and
 * not a measurement. By the names of the default list, whatever their case; another name has no hint.
 */
const HINTS: ReadonlyMap<string, readonly MetricFigureId[]> = new Map([
  ["modularity", ["cycle", "instability"]],
  ["maintainability", ["ca", "cycle"]],
  ["evolvability", ["ca"]],
  ["extensibility", ["ca"]],
  ["deployability", ["ce", "cycle"]],
  ["testability", ["ce"]],
]);

export const HINT_NOTE = "A hint from the lines of the model. A high number is not bad in itself, and it never changes the stars.";

/** The hints beside a characteristic of a part; none when the part is not measured or has no line. `cycle`: how many members its cycle has, 0 for none. */
export function hintsFor(name: string, row: Pick<MetricRow, "ca" | "ce" | "instability"> | undefined, cycle: number): CharacteristicHint[] {
  if (!row) return [];
  return (HINTS.get(name.toLowerCase()) ?? []).flatMap((figure): CharacteristicHint[] => {
    if (figure === "cycle") return cycle ? [{ figure, text: cycle === 1 ? "has a line to itself" : `in a cycle of ${cycle}` }] : [];
    if (row.instability === null) return [];
    if (figure === "instability") return [{ figure, text: `instability ${instabilityText(row.instability)}` }];
    if (figure === "ca") return row.ca ? [{ figure, text: `${row.ca} ${row.ca === 1 ? "depends" : "depend"} on it` }] : [];
    return row.ce ? [{ figure, text: `depends on ${row.ce}` }] : [];
  });
}

// ------------------------------------------------------------------ vitality

/** A number that dp could not work out, and why: never shown as 0. */
export interface NotCounted {
  notCounted: string;
}
export const isNotCounted = (v: unknown): v is NotCounted => typeof v === "object" && v !== null && "notCounted" in v;

/** What the vitality figures are worked out from. Everything is about the same scope: the whole model, or a part and what is inside it. */
export interface VitalityInput {
  /** The project's own software systems and containers (external systems are left out), and how many have current stars. */
  parts: { of: number; rated: number };
  /** The rows with stars: the day each was last changed, "" when it is not recorded. */
  ratingDays: readonly string[];
  /** The days of the proposed and accepted decisions, and how many decisions need a look (`decisionNeedsLook`). */
  decisions: { days: readonly string[]; needLook: number } | NotCounted;
  /** The open findings, counted as on the Findings button; `partly`: some checks could not look. */
  findings: { open: number; partly: boolean } | NotCounted;
  /** YYYY-MM-DD, or null in an export without a date. */
  today: string | null;
}

export const VITALITY_FIGURES = ["rated", "rating-age", "decision-age", "findings", "need-look"] as const;
export type VitalityFigureId = (typeof VITALITY_FIGURES)[number];

export interface VitalityFigure {
  id: VitalityFigureId;
  label: string;
  /** What it is now, or why it is not counted. */
  value: string;
  counted: boolean;
  /** More about the number, or "". */
  note: string;
  /** How it is calculated. */
  how: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;

/** `today` as a day to count from: null for none, and for the "0000-01-01" that an export without a date has. */
export const countingDay = (today: string | null | undefined): string | null => (today && DAY.test(today) && today > "1970" ? today : null);

/** The middle age in days (of an even number of days, the lower middle one); a day after `today` counts as today. null for no day. */
export function medianAge(days: readonly string[], today: string): number | null {
  const now = dayNumber(today);
  const ages = days
    .filter((d) => DAY.test(d))
    .map((d) => Math.max(0, now - dayNumber(d)))
    .sort((a, b) => a - b);
  return ages.length ? ages[Math.floor((ages.length - 1) / 2)]! : null;
}

const daysText = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;
const NO_DAY = "not counted: this export has no date";

/** The five figures, always in this order. They are never made into one number: its weights would be ours, and nobody measured them (MOD-14). */
export function vitality(input: VitalityInput): VitalityFigure[] {
  const { parts, decisions, findings } = input;
  const today = countingDay(input.today);
  const figure = (id: VitalityFigureId, label: string, how: string, value: string | NotCounted, note = ""): VitalityFigure => {
    const text = isNotCounted(value) ? `not counted: ${value.notCounted}` : value;
    const counted = !text.startsWith("not counted");
    return { id, label, how, value: text, counted, note: counted ? note : "" };
  };

  const dated = input.ratingDays.filter((d) => DAY.test(d));
  const undated = input.ratingDays.length - dated.length;
  const age = (days: readonly string[], none: string): string => {
    if (!today) return NO_DAY;
    const median = medianAge(days, today);
    return median === null ? `not counted: ${none}` : daysText(median);
  };
  return [
    figure(
      "rated",
      "Parts rated",
      "The software systems and containers of the project with current stars for at least one characteristic ÷ all of them. External systems are left out.",
      parts.of ? `${parts.rated} of ${parts.of} (${Math.round((parts.rated / parts.of) * 100)}%)` : { notCounted: "there is no software system or container of your own here" },
    ),
    figure(
      "rating-age",
      "Age of the ratings",
      "The middle one of the days since each row's stars were last changed, current or needed. Rows without a day are left out.",
      age(dated, input.ratingDays.length ? "no rating has a day yet" : "nothing is rated"),
      dated.length && undated ? `${undated} more without a day` : "",
    ),
    figure(
      "decision-age",
      "Age of the decisions",
      "The middle one of the days since the date of each proposed or accepted decision.",
      isNotCounted(decisions) ? decisions : age(decisions.days, "there is no proposed or accepted decision with a date"),
    ),
    figure(
      "findings",
      "Open findings",
      "The findings to look at, counted as on the Findings button: acknowledged ones, empty fields and suggestions are left out.",
      isNotCounted(findings) ? findings : String(findings.open),
      !isNotCounted(findings) && findings.partly ? "some checks could not look" : "",
    ),
    figure(
      "need-look",
      "Decisions that need a look",
      "Decisions that are proposed, or whose review, deadline or expiry has come, whose trigger was met, or that rest on an assumption that did not hold.",
      isNotCounted(decisions) ? decisions : String(decisions.needLook),
      !isNotCounted(decisions) && !today ? "without the ones whose day has come: this export has no date" : "",
    ),
  ];
}

// ------------------------------------------------------------------ the table as a file

/** A row of the table with the part it is about. */
export interface TableRow extends CharacteristicRow {
  part: { id: string; name: string };
}

/** The columns of the CSV. People's spreadsheets read them, so never rename or reorder one; a new one goes at the end. */
export const CSV_COLUMNS = ["Element ID", "Element", "Characteristic", "Needed", "Needed from", "Current", "Gap", "Driving", "Why", "Expected change", "Decisions"] as const;
/** The columns a comparison adds. */
export const CSV_BEFORE = ["Needed before", "Current before"] as const;

const decisionsText = (row: TableRow, decisions: ReadonlyMap<string, CharacteristicDecision>): string =>
  row.decisions
    .map((d) => {
      const of = decisions.get(d.file);
      return `${expectedText(d)}${of ? ` (${of.title}, ${of.status})` : ""}`;
    })
    .join("; ");

/**
 * The table as CSV, as it shows: who set a row, and when, is in the details of the row only and never here. The gap and the expected
 * change are number cells (a text "+1" would be read as a formula). `compared` adds what each row had.
 */
export function characteristicsCsv(rows: readonly TableRow[], decisions: readonly CharacteristicDecision[], opts: { compared?: boolean; bom?: boolean } = {}): string {
  const known = decisionsByFile(decisions);
  const cell = (v: number | null | undefined): CsvCell => v ?? "";
  return toCsv(
    [...CSV_COLUMNS, ...(opts.compared ? CSV_BEFORE : [])],
    rows.map((r) => {
      // In a comparison a row that did not change had what it has now.
      const was: CharacteristicBefore | null = r.was === undefined ? r : r.was;
      return [
        r.part.id,
        r.part.name,
        r.name,
        cell(r.target),
        r.targetFrom ?? "",
        cell(r.rating),
        cell(r.gap),
        r.driving ? "yes" : "",
        r.note ?? "",
        cell(expectedChange(r, known)),
        decisionsText(r, known),
        ...(opts.compared ? [cell(was?.target), cell(was?.rating)] : []),
      ];
    }),
    { bom: opts.bom },
  );
}

/** The table as Markdown, as it shows. */
export function characteristicsMarkdown(rows: readonly TableRow[], decisions: readonly CharacteristicDecision[], opts: { title: string; compared?: string | null }): string {
  const known = decisionsByFile(decisions);
  const line = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
  const head = ["Part", "Characteristic", "Needed", "Current", "Gap", "Why", "Decisions", ...(opts.compared ? ["Change"] : [])];
  const body = rows.map((r) =>
    line(
      [
        r.part.name,
        `${r.name}${r.driving ? " (driving)" : ""}`,
        `${isStars(r.target) ? r.target : ""}${r.targetFrom ? ` (${FROM_SYSTEM})` : ""}`,
        isStars(r.rating) ? String(r.rating) : "not rated",
        gapText(r.gap),
        r.note ?? "",
        decisionsText(r, known),
        ...(opts.compared ? [[changeMark(r), changeWords(r)].filter(Boolean).join(" ")] : []),
      ].map((c) => markdownCell(c, 1000)),
    ),
  );
  return [
    `# ${markdownCell(opts.title)}`,
    "",
    ...(opts.compared ? [`Compared with ${markdownCell(opts.compared)}.`, ""] : []),
    ...(rows.length ? [line(head), line(head.map(() => "---")), ...body] : ["Nothing is rated here."]),
    "",
  ].join("\n");
}
