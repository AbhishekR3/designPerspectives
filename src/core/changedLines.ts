/**
 * Which lines of a text are not in an older version of it: what backtracking marks as changed (COD-04). Pure, no imports.
 *
 * dp compares the two texts itself, because `git diff` and `git status` can start programs a repository's settings name
 * (gitRun.ts). The lines both texts start and end with are set aside, and the shortest edit between the rest is looked for
 * (Myers' algorithm). Two texts that differ too much for that (`EDITS_MAX`, `STEPS_MAX`) count as changed from the first line
 * that differs to the last one, so a file costs a bounded time whatever it holds.
 *
 * Line endings are ignored: git can keep a file with other line endings than the file on disk has.
 */

/** Lines from `from` to `to`, both included, counted from 1. */
export interface LineRange {
  from: number;
  to: number;
}

/** Most added and removed lines looked for one by one, and most steps the search takes (about 30 ms). */
const EDITS_MAX = 2000;
const STEPS_MAX = 10_000_000;

const linesOf = (text: string): string[] => text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
const isBlank = (line: string | undefined): boolean => line === undefined || line.trim() === "";

/** True when the texts are the same but for their line endings. */
export function sameText(a: string, b: string): boolean {
  return a === b || a.replaceAll("\r\n", "\n") === b.replaceAll("\r\n", "\n");
}

/** Every line of a text (without the empty one after a final line break). Empty for a text with no line that says anything. */
export function allLines(text: string): LineRange[] {
  return trimmed([{ from: 1, to: linesOf(text).length }], linesOf(text));
}

/**
 * The lines of `after` that are not in `before`, in order and apart from each other. Where lines were only removed, the line
 * before them stands for them (the first line, at the start of the text). A blank line at either end of a range says nothing
 * about the code around it (the gap before a new function), so it is left out.
 */
export function changedLines(before: string, after: string): LineRange[] {
  if (before === after) return [];
  const a = linesOf(before);
  const b = linesOf(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const aEnd = a.length - tail;
  const bEnd = b.length - tail;
  if (head === aEnd && head === bEnd) return [];
  // Lines only added, or only removed, need no search.
  const found = head === aEnd || head === bEnd ? null : editsOf(a, b, head, aEnd, bEnd);
  const hunks = found ?? [{ aFrom: head, aTo: aEnd, bFrom: head, bTo: bEnd }];
  const ranges: LineRange[] = [];
  for (const [i, h] of hunks.entries()) {
    place(h, a, b, hunks[i - 1], hunks[i + 1]);
    // `bFrom` counts from 0, so it is also the number of the line before the hunk.
    const range = h.bFrom < h.bTo ? { from: h.bFrom + 1, to: h.bTo } : { from: Math.max(1, h.bFrom), to: Math.max(1, h.bFrom) };
    const last = ranges.at(-1);
    if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
    else ranges.push(range);
  }
  return trimmed(ranges, b);
}

/** The ranges without the blank lines at their ends; a range of blank lines only is left out. */
function trimmed(ranges: readonly LineRange[], lines: readonly string[]): LineRange[] {
  const out: LineRange[] = [];
  for (let { from, to } of ranges) {
    while (from <= to && isBlank(lines[from - 1])) from++;
    while (to >= from && isBlank(lines[to - 1])) to--;
    if (from <= to) out.push({ from, to });
  }
  return out;
}

/** Lines `aFrom` to `aTo` of the older text became lines `bFrom` to `bTo` (from 0, the end not included). */
interface Hunk {
  aFrom: number;
  aTo: number;
  bFrom: number;
  bTo: number;
}

/**
 * Lines that were only added, or only removed, can often be told in several places: a new function between two others is "its
 * lines and its closing brace" as much as "the closing brace above it, the gap and its first lines". The last place where they
 * end with a blank line is taken, else the last place: there they begin and end where a person sees the change begin and end.
 */
function place(h: Hunk, a: readonly string[], b: readonly string[], prev: Hunk | undefined, next: Hunk | undefined): void {
  const added = h.aFrom === h.aTo;
  if (added === (h.bFrom === h.bTo)) return; // lines replaced by others: there is one place only
  const [lines, from, to, first, end] = added ? [b, h.bFrom, h.bTo, prev?.bTo ?? 0, next?.bFrom ?? b.length] : [a, h.aFrom, h.aTo, prev?.aTo ?? 0, next?.aFrom ?? a.length];
  let down = 0;
  while (to + down < end && lines[from + down] === lines[to + down]) down++;
  let up = 0;
  while (from - up > first && lines[from - up - 1] === lines[to - up - 1]) up++;
  let by = down;
  while (by >= -up && !isBlank(lines[to + by - 1])) by--;
  if (by < -up) by = down;
  h.aFrom += by;
  h.aTo += by;
  h.bFrom += by;
  h.bTo += by;
}

/** The shortest edit from lines `start` to `aEnd` of `a` to lines `start` to `bEnd` of `b`, as hunks in order; null when it costs too much to find. */
function editsOf(a: readonly string[], b: readonly string[], start: number, aEnd: number, bEnd: number): Hunk[] | null {
  const n = aEnd - start;
  const m = bEnd - start;
  // Each different line gets a number: numbers are compared faster than texts.
  const ids = new Map<string, number>();
  const numbers = (lines: readonly string[], end: number): Int32Array => {
    const out = new Int32Array(end - start);
    for (let i = start; i < end; i++) {
      const line = lines[i]!;
      let id = ids.get(line);
      if (id === undefined) ids.set(line, (id = ids.size));
      out[i - start] = id;
    }
    return out;
  };
  const x = numbers(a, aEnd);
  const y = numbers(b, bEnd);
  // `far[k]`: how far along `x` the best path on diagonal k (x's place minus y's) got with the edits so far; kept for each number
  // of edits, to walk the path back.
  const max = Math.min(n + m, EDITS_MAX);
  const mid = max + 1;
  const far = new Int32Array(2 * max + 3);
  const kept: Int32Array[] = [];
  let steps = 0;
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && far[mid + k - 1]! < far[mid + k + 1]!) ? far[mid + k + 1]! : far[mid + k - 1]! + 1;
      let j = i - k;
      const from = i;
      while (i < n && j < m && x[i] === y[j]) {
        i++;
        j++;
      }
      steps += i - from + 1;
      far[mid + k] = i;
      if (i >= n && j >= m) return hunksOf(kept, d, n, m, start);
    }
    if (steps > STEPS_MAX) return null;
    kept.push(far.slice(mid - d - 1, mid + d + 2));
  }
  return null;
}

/** Walk the path back from the end of both texts (`d` edits; `kept[e]` holds the diagonals -e-1 to e+1 after e edits) and gather its edits into hunks. */
function hunksOf(kept: readonly Int32Array[], d: number, n: number, m: number, start: number): Hunk[] {
  const out: Hunk[] = [];
  let i = n;
  let j = m;
  for (let e = d; e > 0; e--) {
    const far = kept[e - 1]!;
    const at = (k: number): number => far[k + e]!; // kept[e - 1] starts at diagonal -e
    const k = i - j;
    const down = k === -e || (k !== e && at(k - 1) < at(k + 1)); // the edit was a line of `b` added, else a line of `a` removed
    const px = at(down ? k + 1 : k - 1);
    const py = px - (down ? k + 1 : k - 1);
    // The edit goes from (px, py) one step; the lines after it up to (i, j) are the same in both.
    const hunk = down ? { aFrom: px, aTo: px, bFrom: py, bTo: py + 1 } : { aFrom: px, aTo: px + 1, bFrom: py, bTo: py };
    const last = out.at(-1);
    if (last && last.aFrom === hunk.aTo && last.bFrom === hunk.bTo) {
      last.aFrom = hunk.aFrom;
      last.bFrom = hunk.bFrom;
    } else out.push(hunk);
    i = px;
    j = py;
  }
  return out.reverse().map((h) => ({ aFrom: h.aFrom + start, aTo: h.aTo + start, bFrom: h.bFrom + start, bTo: h.bTo + start }));
}
