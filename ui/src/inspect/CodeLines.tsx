/**
 * One code file of a backtracking step (Wave 5b, COD-04): its functions, and on request the whole file as the version shown
 * has it, with the highlighted lines named in words. Only the lines in view are in the page, so a long file scrolls freely.
 * Everything the file says is shown as plain text.
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { sameEntry } from "../panels/keyCodeText";
import { CODE_COVERAGE, KEY_CODE_MAX, type BacktrackFile, type CodeFile, type CodeHighlight, type KeyCodeEntry } from "../types";
import { highlightName, highlightSummary, highlightWord, linesText } from "./highlightText";
import { errorMessage } from "../common/errorText";

/** Every line has this height, so the lines in view follow from the scroll place. */
const LINE_HEIGHT = 18;
const BOX_MAX = 420;
/** Lines drawn above and below the ones in view. */
const AROUND = 20;

/** Pinning into the key code of the element that owns the file; absent where the person cannot change it. */
export interface PinControl {
  keyCode: KeyCodeEntry[];
  busy: boolean;
  /** Add the entry, or remove it when `remove`; resolves true when it was saved. */
  toggle(entry: KeyCodeEntry, remove: boolean): Promise<boolean>;
}

interface Props {
  file: BacktrackFile;
  /** Open at once (the first file of the step with a highlight). */
  startsOpen: boolean;
  readText(path: string): Promise<CodeFile>;
  onOpenFile(path: string): void;
  pin?: PinControl;
  /** Said under the file (its commits). */
  children?: ReactNode;
}

/** Where to scroll to; `focus` moves the keyboard to the code (a person asked for that place). */
interface Goal {
  line: number;
  focus: boolean;
}

export function CodeFileView({ file, startsOpen, readText, onOpenFile, pin, children }: Props) {
  const highlights = file.highlights;
  const [open, setOpen] = useState(startsOpen && file.exists);
  const [goal, setGoal] = useState<Goal | null>(highlights.length ? { line: highlights[0]!.from, focus: false } : null);
  const [at, setAt] = useState(0);
  // The name last chosen by its chip or pinned here, so the pin button stays about it; moving between highlights forgets it.
  const [chosen, setChosen] = useState<{ name: string; line?: number } | null>(null);
  // What a pin did, shown while the key code still says so: an undo (or another change) takes the words away.
  const [said, setSaid] = useState<{ text: string; entry: KeyCodeEntry; pinned: boolean } | null>(null);
  const ids = { path: useId(), body: useId(), full: useId() };

  const index = Math.min(at, Math.max(0, highlights.length - 1));
  const current: CodeHighlight | undefined = highlights[index];
  const move = (by: number) => {
    const next = (index + by + highlights.length) % highlights.length;
    setAt(next);
    setChosen(null);
    setGoal({ line: highlights[next]!.from, focus: false });
  };
  const toggle = () => {
    if (!open) {
      setAt(0);
      setChosen(null);
      setGoal(highlights.length ? { line: highlights[0]!.from, focus: false } : null);
    }
    setOpen(!open);
  };
  const goTo = (name: string, line: number) => {
    setChosen({ name, line });
    setOpen(true);
    setGoal({ line, focus: true });
  };

  const subject = chosen?.name ?? (current ? highlightName(current, file.functions) : null);
  const full = !!pin && pin.keyCode.length >= KEY_CODE_MAX;
  const pinButton = (entry: KeyCodeEntry, name: string, testId: string) => {
    const pinned = pin!.keyCode.find((k) => sameEntry(k, entry));
    const stored = !!pinned;
    // Pinning again keeps no note, so the note is told before and after it goes.
    const note = !!pinned?.note;
    const off = pin!.busy || (!stored && full);
    const label = stored ? `Unpin ${name}` : `Pin ${name}${entry.name ? " as key code" : ""}`;
    return (
      <button
        type="button"
        className="ghost tiny"
        // Not `disabled`: the button keeps the keyboard while a change is saved.
        aria-disabled={off || undefined}
        title={note ? `${label}. Its note goes too; undo brings both back.` : undefined}
        aria-describedby={!stored && full ? ids.full : undefined}
        onClick={async () => {
          if (off) return;
          // Unpinning can take the highlight that named the button: without this, the focused button would turn to another name.
          if (entry.name) setChosen({ name: entry.name, line: entry.line });
          setSaid(null);
          if (await pin!.toggle(entry, stored)) setSaid({ text: stored ? `Unpinned ${name}${note ? " and its note" : ""}.` : `Pinned ${name}.`, entry, pinned: !stored });
        }}
        data-testid={testId}
      >
        {label}
      </button>
    );
  };
  const subjectLine = chosen?.line ?? file.functions.find((f) => f.name === subject)?.line ?? current?.from;

  return (
    <div className="bt-file" data-testid="backtrack-file">
      <div className="pd-head">
        <button className="link" id={ids.path} onClick={() => onOpenFile(file.path)} disabled={!file.exists}>
          {file.path}
        </button>
        {!file.exists && <span className="muted small">missing</span>}
        {file.uncommitted && <span className="bt-badge">not committed</span>}
      </div>
      {file.exists && (
        <div className="bt-toggle">
          <button type="button" className="ghost tiny" aria-expanded={open} aria-controls={open ? ids.body : undefined} aria-describedby={ids.path} onClick={toggle} data-testid="bt-code-toggle">
            {open ? "Hide the code" : "Show the code"}
          </button>
          <span className="muted small" data-testid="bt-code-summary">
            {highlightSummary(highlights)}
          </span>
        </div>
      )}
      {file.functions.length > 0 && (
        <div className="bt-functions">
          {file.functions.map((fn) => (
            <button
              type="button"
              key={`${fn.name}:${fn.line}`}
              className={`chip small${fn.changed ? " changed" : ""}`}
              title={`${fn.kind}, line ${fn.line}${fn.changed ? ", changed recently" : ""}`}
              // The dot is the cue on screen; a screen reader gets the words.
              aria-label={fn.changed ? `${fn.name}, changed recently` : undefined}
              disabled={!file.exists}
              onClick={() => goTo(fn.name, fn.line)}
            >
              {fn.name}
              {fn.changed && " •"}
            </button>
          ))}
        </div>
      )}
      {open && (
        <div id={ids.body} className="bt-code">
          <div className="bt-toolbar" role="group" aria-label={`Highlights of ${file.path}`}>
            <button type="button" className="ghost tiny" disabled={!highlights.length} onClick={() => move(-1)} data-testid="bt-code-previous">
              Previous
            </button>
            <button type="button" className="ghost tiny" disabled={!highlights.length} onClick={() => move(1)} data-testid="bt-code-next">
              Next
            </button>
            <span className="small" role="status" aria-live="polite" data-testid="bt-code-position">
              {current ? `${index + 1} of ${highlights.length}: ${highlightWord(current)}, ${linesText(current.from, current.to)}` : "No highlights"}
            </span>
          </div>
          {pin && (
            <div className="bt-pins">
              {subject && pinButton({ path: file.path, name: subject, ...(subjectLine ? { line: subjectLine } : {}) }, subject, "bt-pin-name")}
              {pinButton({ path: file.path }, "this file", "bt-pin-file")}
              {full && (
                <span className="muted small" id={ids.full}>
                  The most is {KEY_CODE_MAX} entries. Remove one to add another.
                </span>
              )}
              <span className="muted small" role="status" data-testid="bt-pin-said">
                {said && pin.keyCode.some((k) => sameEntry(k, said.entry)) === said.pinned ? said.text : ""}
              </span>
            </div>
          )}
          <CodeText path={file.path} readText={readText} highlights={highlights} goal={goal} />
          <p className="muted small" data-testid="bt-code-coverage">
            {CODE_COVERAGE}
          </p>
        </div>
      )}
      {children}
    </div>
  );
}

/** The file's lines in a box that scrolls both ways; only those in view (and some around them) are drawn. */
function CodeText({ path, readText, highlights, goal }: { path: string; readText(path: string): Promise<CodeFile>; highlights: CodeHighlight[]; goal: Goal | null }) {
  const [file, setFile] = useState<CodeFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [first, setFirst] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  // `readText` changes when the backtracking answer does: the text is read again, the old one stays until it arrives.
  useEffect(() => {
    let live = true;
    readText(path).then(
      (f) => {
        if (!live) return;
        setFile(f);
        setError(null);
      },
      (e: unknown) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [path, readText]);

  const lines = useMemo(() => {
    if (!file) return null;
    const all = file.content.split(/\r?\n/);
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    return all;
  }, [file]);
  // The widest line sets the width to scroll to, whatever is drawn now.
  const widest = useMemo(() => (lines ?? []).reduce((w, l) => Math.max(w, l.length + 3 * (l.split("\t").length - 1)), 0), [lines]);
  const words = useMemo(() => {
    const at = new Map<number, string[]>();
    for (const h of highlights) at.set(h.from, [...(at.get(h.from) ?? []), highlightWord(h)]);
    return new Map([...at].map(([line, w]) => [line, [...new Set(w)].join(" · ")]));
  }, [highlights]);
  const wordsWidth = Math.max(0, ...[...words.values()].map((w) => w.length));

  const ready = lines !== null;
  useLayoutEffect(() => {
    const el = box.current;
    if (!goal || !ready || !el) return;
    el.scrollTop = Math.max(0, (goal.line - 4) * LINE_HEIGHT);
    el.scrollLeft = 0;
    setFirst(Math.floor(el.scrollTop / LINE_HEIGHT));
    if (goal.focus) {
      // A box taller than the panel (200% zoom) is shown from its top, where the line asked for is.
      const panel = el.closest(".backtrack-detail");
      el.scrollIntoView({ block: panel && el.offsetHeight > panel.clientHeight ? "start" : "nearest" });
      el.focus({ preventScroll: true });
    }
  }, [goal, ready]);

  if (error)
    return (
      <p className="error small" role="alert">
        {error}
      </p>
    );
  if (!lines) return <p className="muted small">Loading…</p>;

  const from = Math.max(0, Math.min(first, lines.length - 1) - AROUND);
  const to = Math.min(lines.length, first + Math.ceil(BOX_MAX / LINE_HEIGHT) + AROUND);
  const rows: ReactNode[] = [];
  for (let i = from; i < to; i++) {
    const n = i + 1;
    const marks = highlights.filter((h) => h.from <= n && n <= h.to);
    // One edge colour per line; the words say every kind.
    const kind = ["pinned", "changed", "imported"].find((k) => marks.some((h) => h.kind === k));
    rows.push(
      <div key={n} className={`bt-line${kind ? ` ${kind}` : ""}`} style={{ top: i * LINE_HEIGHT, height: LINE_HEIGHT }} data-line={n}>
        <span className="bt-gutter">
          <span className="bt-words">{words.get(n)}</span>
          <span className="bt-lineno">{n}</span>
        </span>
        <code>{lines[i]}</code>
      </div>,
    );
  }
  const style = { "--bt-words": `${wordsWidth}ch`, "--bt-lineno": `${String(lines.length).length}ch` } as CSSProperties;
  return (
    <>
      {file?.masked && (
        <p className="muted small" data-testid="bt-code-masked">
          Secret values are masked.
        </p>
      )}
      <div
        ref={box}
        className="bt-lines"
        style={{ ...style, maxHeight: BOX_MAX }}
        tabIndex={0}
        role="region"
        aria-label={`${path.split("/").pop()}, ${lines.length} line${lines.length === 1 ? "" : "s"}`}
        onScroll={(e) => setFirst(Math.floor(e.currentTarget.scrollTop / LINE_HEIGHT))}
        data-testid="bt-code-lines"
      >
        <div className="bt-lines-all" style={{ height: lines.length * LINE_HEIGHT, width: `calc(var(--bt-words) + var(--bt-lineno) + ${widest}ch + 6ch)` }}>
          {rows}
        </div>
      </div>
    </>
  );
}
