/**
 * Key code of an element (Wave 5a, COD-15): the main files and named things in its code, each checked against the version shown,
 * with a search to pin more, dp's suggestions when asked for (they read the element's code, so never on a click) and "Propose
 * with BMO". An element with no code paths has no code to search: it says so. Everything the code says (a line of text, a name)
 * is shown as plain text. In a static export the stored rows are text only: the export reads no code, so nothing is requested.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { useCodeOff } from "../common/codeOff";
import { isExport } from "../exportMode";
import { KEY_CODE_MAX, type CodeSearchLine, type CodeSearchMatch, type ElementSummary, type KeyCodeCheck, type KeyCodeEntry, type KeyCodeResponse, type CodeSearchResult } from "../types";
import { Section } from "./formParts";
import { checkLine, keyCodeLabel, linePin, sameEntry } from "./keyCodeText";
import { errorMessage } from "../common/errorText";

const MATCH_WORDS: Record<CodeSearchMatch, string> = { whole: "whole name", style: "another naming style", part: "part of a longer name" };

interface Props {
  element: ElementSummary;
  /** The person may change this element (not read-only, not a removed box). */
  editable: boolean;
  /** Save the whole key code list (the element's normal save). */
  save(patch: { keyCode: KeyCodeEntry[] }): Promise<boolean>;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  /** Absent in a static export (no BMO). */
  onPropose?(id: string, name: string): void;
  /**
   * The model shown (`state.model.ref`). The checks are made again when it changes, or when this element's name, code paths or
   * key code do: never on other edits, so moving a box does not read the element's files again. dp's suggestions are asked for
   * by the person, and forgotten when the element, its code paths or the model shown change.
   */
  modelRef: string;
}

export function KeyCodeSection(p: Props) {
  const { element } = p;
  return (
    <Section title="Key code" count={element.keyCode.length} testId="sec-key-code" part="dp.code.key" footer={<KeyCodeBody {...p} />}>
      {null}
    </Section>
  );
}

function KeyCodeBody({ element, editable, save, onOpenFile, onPropose, modelRef }: Props) {
  const exported = isExport();
  const codeOff = useCodeOff();
  // The stored rows are text only: where the export reads no code, and where there is none to read now.
  const textOnly = exported || codeOff !== null;
  const [checked, setChecked] = useState<KeyCodeResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const stored = JSON.stringify(element.keyCode);
  const paths = element.codePaths.join("\n");
  useEffect(() => {
    if (textOnly) return;
    let live = true;
    api
      .codeKey(element.id)
      .then((r) => {
        if (!live) return;
        setChecked(r);
        setFailed(null);
      })
      .catch((e: unknown) => live && setFailed(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [textOnly, element.id, element.name, stored, paths, modelRef]);

  const entries = element.keyCode;
  const full = entries.length >= KEY_CODE_MAX;
  const mapped = element.codePaths.length > 0;
  const checkOf = (e: KeyCodeEntry): KeyCodeCheck | undefined => (checked && checked.owner === element.id ? checked.entries.find((c) => sameEntry(c.entry, e) && c.entry.line === e.line) : undefined);
  // One change at a time: each sends the whole list, so a second click before the reload would drop the first change.
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const change = async (list: KeyCodeEntry[]): Promise<boolean> => {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    try {
      return await save({ keyCode: list });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  // A pinned or removed row takes its button away: focus goes to this short status line (also read out), never to the page top.
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState("");
  const done = (text: string) => {
    setSaid(text);
    requestAnimationFrame(() => statusRef.current?.focus());
  };
  const pin = async (e: KeyCodeEntry) => {
    const ok = await change([...entries, e]);
    if (ok) done(`Pinned ${keyCodeLabel(e)}.`);
    return ok;
  };
  const unpin = async (i: number) => {
    const gone = entries[i];
    const ok = await change(entries.filter((_, j) => j !== i));
    if (ok && gone) done(`Removed ${keyCodeLabel(gone)}.`);
    return ok;
  };

  return (
    <div className="key-code" data-testid="key-code" aria-busy={busy || undefined}>
      <p ref={statusRef} tabIndex={-1} role="status" className="muted small key-code-said" data-testid="key-code-said">
        {said}
      </p>
      {codeOff !== null && (
        <p className="small key-code-warn" data-testid="key-code-off">
          {codeOff}
        </p>
      )}
      {!textOnly && <Languages checked={checked && checked.owner === element.id ? checked : null} />}
      {entries.length === 0 && <p className="muted small">No key code pinned yet.{!textOnly && editable && mapped ? " Search for a name or pick a file below." : ""}</p>}
      {entries.length > 0 && (
        <ul className="key-code-list" aria-label="Key code of this element">
          {entries.map((e, i) => {
            const c = checkOf(e);
            const line = c?.line ?? e.line;
            return (
              <li
                key={`${e.path}:${e.name ?? ""}:${i}`}
                className="key-code-row"
                data-part={i}
                data-testid="key-code-row"
                data-status={exported ? "export" : codeOff !== null ? "off" : (c?.status ?? "pending")}
              >
                <div className="key-code-main">
                  {textOnly ? (
                    <code className="key-code-text">{keyCodeLabel(e)}</code>
                  ) : (
                    <button
                      type="button"
                      className="chip key-code-chip"
                      onClick={() => onOpenFile(e.path, line ? { from: line, to: line } : undefined)}
                      title={`Open ${e.path}${line ? ` at line ${line}` : ""}`}
                      data-testid="key-code-open"
                    >
                      {keyCodeLabel(e)}
                    </button>
                  )}
                  {editable && !exported && (
                    <button
                      type="button"
                      className="ghost tiny"
                      onClick={() => void unpin(i)}
                      disabled={busy}
                      aria-label={`Remove ${keyCodeLabel(e)} from the key code`}
                      title="Remove from the key code"
                      data-testid="key-code-remove"
                    >
                      Remove
                    </button>
                  )}
                </div>
                {!textOnly && c && <CheckText check={c} />}
                {e.note && <p className="key-code-note small">{e.note}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {failed && !textOnly && (
        <p className="muted small" role="status" data-testid="key-code-failed">
          The key code could not be checked: {failed}
        </p>
      )}
      {!exported && editable && full && (
        <p className="muted small" data-testid="key-code-full">
          The most is {KEY_CODE_MAX} entries. Remove one to add another.
        </p>
      )}
      {!textOnly && editable && !mapped && (
        <p className="muted small" data-testid="key-code-no-paths">
          This element has no code paths, so it has no code to search: add its code paths in the Code section first.
        </p>
      )}
      {!textOnly && editable && !full && mapped && (
        <>
          <KeyCodeSearch element={element} onPin={pin} onOpenFile={onOpenFile} pinned={entries} busy={busy} />
          <PinFile element={element} onPin={pin} pinned={entries} modelRef={modelRef} busy={busy} />
          {/* A new element, other code paths or another model shown starts it afresh (a late answer for the old one is dropped). */}
          <SuggestFiles key={`${element.id}\n${paths}\n${modelRef}`} element={element} pinned={entries} onPin={pin} onOpenFile={onOpenFile} busy={busy} />
        </>
      )}
      {!textOnly && onPropose && element.codePaths.length > 0 && (
        <div>
          <button
            type="button"
            className="ghost tiny"
            onClick={() => onPropose(element.id, element.name)}
            title="BMO proposes key code; each row is checked against the code before you can pin it"
            data-testid="key-code-propose"
          >
            Propose with BMO
          </button>
        </div>
      )}
    </div>
  );
}

/** The element's code files per language, counted from their names. */
function Languages({ checked }: { checked: KeyCodeResponse | null }) {
  const languages = checked?.languages ?? [];
  if (languages.length === 0) return null;
  return (
    <p className="muted small key-code-languages" data-testid="key-code-languages">
      {languages.map((l) => `${l.language} ${l.files} file${l.files === 1 ? "" : "s"}`).join(", ")}
      {checked?.languagesCut ? `. ${checked.languagesCut}` : ""}
    </p>
  );
}

/** What the check found, in words (never colour alone, `checkLine`). ok, moved and not checked are quiet; a missing file or name is a warning. */
function CheckText({ check }: { check: KeyCodeCheck }) {
  const { text, warn } = checkLine(check);
  return (
    <span className={warn ? "small key-code-check key-code-warn" : "muted small key-code-check"} data-testid="key-code-check" data-status={check.status}>
      {text}
    </span>
  );
}

/** A line of masked code with the match marked; plain text only. */
function Highlighted({ line }: { line: CodeSearchLine }): ReactNode {
  const [a, b] = line.at;
  if (!(a >= 0 && b > a && b <= line.text.length)) return line.text;
  return (
    <>
      {line.text.slice(0, a)}
      <mark>{line.text.slice(a, b)}</mark>
      {line.text.slice(b)}
    </>
  );
}

function KeyCodeSearch({
  element,
  onPin,
  onOpenFile,
  pinned,
  busy: saving,
}: {
  busy: boolean;
  element: ElementSummary;
  onPin(e: KeyCodeEntry): Promise<boolean>;
  onOpenFile: Props["onOpenFile"];
  pinned: KeyCodeEntry[];
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<CodeSearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    const text = q.trim();
    if (!text) return;
    setBusy(true);
    setProblem(null);
    try {
      setResult(await api.codeSearch({ q: text, scope: element.id }));
    } catch (e) {
      setResult(null);
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const isPinned = (e: KeyCodeEntry) => pinned.some((k) => sameEntry(k, e));
  return (
    <div className="key-code-search" data-testid="key-code-search">
      <form
        className="row"
        role="search"
        aria-label="Search this element's code"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="field" htmlFor={`${id}-q`} style={{ flex: 1 }}>
          <span>Find a name in this element's code</span>
          <input id={`${id}-q`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="a function, class or type" data-testid="key-code-query" />
        </label>
        <button type="submit" disabled={busy || !q.trim()} data-testid="key-code-search-run">
          Search
        </button>
      </form>
      <div role="status" aria-live="polite">
        {busy && <p className="muted small">Searching…</p>}
        {problem && (
          <p className="small key-code-warn" data-testid="key-code-search-problem">
            Search problem: {problem}
          </p>
        )}
        {result && !busy && (
          <p className="muted small" data-testid="key-code-search-summary">
            {result.files.length === 0
              ? `No file holds “${result.query}”.`
              : `${result.files.length}${result.more ? "+" : ""} file${result.files.length === 1 ? " holds" : "s hold"} “${result.query}”.`}
            {result.cut ? ` ${result.cut}` : ""}
          </p>
        )}
      </div>
      {result && result.files.length > 0 && (
        <ul className="key-code-results" aria-label={`Search results for ${result.query}`} data-testid="key-code-results">
          {result.files.map((f) => (
            <li key={f.path} className="key-code-result" data-testid="key-code-result">
              <div className="key-code-main">
                <button type="button" className="chip key-code-chip" onClick={() => onOpenFile(f.path)} title={`Open ${f.path}`}>
                  {f.path}
                </button>
                {isPinned({ path: f.path }) ? (
                  <span className="muted small">File pinned</span>
                ) : (
                  <button type="button" className="ghost tiny" onClick={() => void onPin({ path: f.path })} aria-label={`Pin file ${f.path}`} disabled={saving} data-testid="key-code-pin-file">
                    Pin file
                  </button>
                )}
              </div>
              <p className="muted small">
                {MATCH_WORDS[f.match]}
                {f.inPath ? ", also in the file's name" : ""} · {f.hits} line{f.hits === 1 ? "" : "s"}
                {f.def ? " · looks like the definition" : ""}
              </p>
              <ul className="key-code-lines">
                {f.lines.map((l) => {
                  // No name can be taken from this line: nothing to pin here but the file, which has its own Pin above.
                  const entry = linePin(f.path, l);
                  return (
                    <li key={l.line} className="key-code-line">
                      <span className="muted small key-code-lineno">{l.line}</span>
                      {l.def && <span className="muted small key-code-def">looks like a definition</span>}
                      <code className="key-code-linetext">
                        <Highlighted line={l} />
                      </code>
                      {entry === null ? null : isPinned(entry) ? (
                        <span className="muted small">Pinned</span>
                      ) : (
                        <button type="button" className="ghost tiny" onClick={() => void onPin(entry)} aria-label={`Pin line ${l.line} of ${f.path}`} disabled={saving} data-testid="key-code-pin-line">
                          Pin
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Add one of the element's own files as a main file. */
function PinFile({ element, onPin, pinned, modelRef, busy }: { busy: boolean; element: ElementSummary; onPin(e: KeyCodeEntry): Promise<boolean>; pinned: KeyCodeEntry[]; modelRef: string }) {
  const id = useId();
  const [files, setFiles] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const paths = element.codePaths.join("\n");
  useEffect(() => {
    if (!paths) return;
    let live = true;
    api
      .codeFiles(element.id)
      .then((r) => live && setFiles(r.files))
      .catch(() => live && setFiles([]));
    return () => {
      live = false;
    };
  }, [element.id, paths, modelRef]);
  const free = files.filter((f) => !pinned.some((k) => k.path === f && !k.name));
  if (free.length === 0) return null;
  return (
    <div className="row key-code-pickfile">
      <label className="field" htmlFor={`${id}-f`} style={{ flex: 1 }}>
        <span>Pin one of its files</span>
        <select id={`${id}-f`} value={pick} onChange={(e) => setPick(e.target.value)} data-testid="key-code-file-pick">
          <option value="">Choose a file</option>
          {free.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={!pick || busy}
        onClick={async () => {
          if (await onPin({ path: pick })) setPick("");
        }}
        data-testid="key-code-file-pin"
      >
        Pin file
      </button>
    </div>
  );
}

/**
 * dp's suggestions, made when the person asks: they read the element's files up to the search caps, which on a large folder
 * holds the server for up to the search's time budget, so opening an element never makes them. Keyed by the element, its code
 * paths and the model shown, so a change of any of them starts afresh.
 */
function SuggestFiles({
  element,
  pinned,
  onPin,
  onOpenFile,
  busy,
}: {
  busy: boolean;
  element: ElementSummary;
  pinned: KeyCodeEntry[];
  onPin(e: KeyCodeEntry): Promise<boolean>;
  onOpenFile: Props["onOpenFile"];
}) {
  const [got, setGot] = useState<KeyCodeResponse | null>(null);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const ask = async () => {
    setAsking(true);
    setFailed(null);
    try {
      setGot(await api.codeKey(element.id, { hints: true }));
    } catch (e) {
      setFailed(errorMessage(e));
    } finally {
      setAsking(false);
    }
  };
  const open = got ? got.hints.filter((h) => !pinned.some((k) => k.path === h.path && !k.name)) : [];
  return (
    <div data-testid="key-code-hints">
      <button
        type="button"
        className="ghost tiny"
        onClick={() => void ask()}
        disabled={asking}
        title="dp looks at this element's files and suggests main files; nothing is sent anywhere"
        data-testid="key-code-suggest"
      >
        {got ? "Suggest files again" : "Suggest files"}
      </button>
      <div role="status" aria-live="polite">
        {asking && <p className="muted small">Looking at the files…</p>}
        {failed && (
          <p className="small key-code-warn" data-testid="key-code-suggest-failed">
            dp could not suggest files: {failed}
          </p>
        )}
        {got && !asking && open.length === 0 && (
          <p className="muted small" data-testid="key-code-no-hints">
            dp has no other file to suggest.
          </p>
        )}
      </div>
      {open.length > 0 && <h4 className="small">dp suggests these files</h4>}
      {open.length > 0 && (
        <ul className="key-code-list" aria-label="Files dp suggests as key code">
          {open.map((h) => (
            <li key={h.path} className="key-code-row" data-testid="key-code-hint">
              <div className="key-code-main">
                <button type="button" className="chip key-code-chip" onClick={() => onOpenFile(h.path)} title={`Open ${h.path}`}>
                  {h.path}
                </button>
                <button
                  type="button"
                  className="ghost tiny"
                  onClick={() => void onPin({ path: h.path })}
                  aria-label={`Pin file ${h.path}, suggested by dp`}
                  disabled={busy}
                  data-testid="key-code-pin-hint"
                >
                  Pin file
                </button>
              </div>
              <p className="muted small">{h.why}</p>
            </li>
          ))}
        </ul>
      )}
      {got?.hintsCut && <p className="muted small">{got.hintsCut}</p>}
    </div>
  );
}
