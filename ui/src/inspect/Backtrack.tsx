import { useEffect, useMemo, useRef, useState } from "react";
import { api, type BacktrackQuery } from "../api";
import { isExport } from "../exportMode";
import { useTellClosed } from "../panels/formParts";
import { sameEntry } from "../panels/keyCodeText";
import { CodeFileView, type PinControl } from "./CodeLines";
import { asRecord, SamplePayload } from "./SamplePayload";
import type { AppState, BacktrackFile, BacktrackResult, BacktrackStep, CodeFile, CommitInfo, KeyCodeEntry } from "../types";

const WINDOWS = [7, 14, 30];
const DEFAULT_DAYS = 7;
const CUSTOM = "custom";

/** A field name compared loosely: case, "_" and "-" ignored (closing_balance = closingBalance). */
const norm = (k: string) => k.toLowerCase().replace(/[_-]/g, "");
/** The words in a field name (camelCase and snake_case split). */
const words = (k: string) =>
  k
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);

function fieldOf(rec: Record<string, unknown> | null, field: string): { key: string; value: unknown } | null {
  if (!rec) return null;
  const key = Object.keys(rec).find((k) => norm(k) === norm(field));
  return key === undefined ? null : { key, value: rec[key] };
}

/** A target field worth following first: one whose value changed on the way, else one that came from an earlier step, else the first. */
function defaultField(target: Record<string, unknown>, steps: BacktrackStep[]): string | null {
  const keys = Object.keys(target);
  const earlier = steps.slice(0, -1).map((s) => asRecord(s.example));
  const values = (k: string) => earlier.map((r) => fieldOf(r, k)).filter((v): v is { key: string; value: unknown } => v !== null);
  const changed = keys.find((k) => new Set([...values(k), { key: k, value: target[k] }].map((v) => JSON.stringify(v.value))).size > 1);
  return changed ?? keys.find((k) => values(k).length > 0) ?? keys[0] ?? null;
}

const ago = (iso: string) => {
  const d = Math.round((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};
/** Each file is asked for once per backtracking answer, when it is first opened. */
function textReader(_answer: BacktrackResult | null): (path: string) => Promise<CodeFile> {
  const asked = new Map<string, Promise<CodeFile>>();
  return (path) => {
    let p = asked.get(path);
    if (!p) {
      p = api.codeFile(path);
      asked.set(path, p);
      p.catch(() => asked.delete(path));
    }
    return p;
  };
}

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/**
 * Backtracking: from one step back to where its data came from. Left, the steps from the chosen one
 * back to the first, with the ones changed recently marked. Right, the selected step: its data
 * against the step before, one field's values through every step, the code behind it (functions
 * changed recently marked) and the commits that changed its code and its part of the model.
 */
export function Backtrack({
  state,
  query,
  onClose,
  onOpenFile,
  onReveal,
  mutate,
}: {
  state: AppState;
  query: BacktrackQuery;
  onClose(): void;
  onOpenFile(path: string): void;
  onReveal(id: string): void;
  /** Save a change; absent while the model cannot be edited here. */
  mutate?(fn: () => Promise<unknown>): Promise<boolean>;
}) {
  const [days, setDays] = useState(DEFAULT_DAYS);
  // "Custom…" shows a number field; `typed` is its text, and `days` takes it on Enter or when the field loses focus, only if it is a whole number from 1 to 365.
  const [custom, setCustom] = useState(false);
  const [typed, setTyped] = useState(String(DEFAULT_DAYS));
  const typedNumber = Number(typed);
  const typedValid = typed.trim() !== "" && Number.isInteger(typedNumber) && typedNumber >= 1 && typedNumber <= 365;
  const [typedBad, setTypedBad] = useState(false);
  const applyTyped = () => {
    if (typedValid) {
      setTypedBad(false);
      setDays(typedNumber);
    } else setTypedBad(true);
  };
  const [result, setResult] = useState<BacktrackResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [field, setField] = useState<string | null>(null);
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    let live = true;
    setError(null);
    api.backtrack(JSON.parse(queryKey) as BacktrackQuery, days).then(
      (r) => {
        if (!live) return;
        setResult(r);
        setPicked((p) => (p !== null && r.steps.some((s) => s.index === p) ? p : r.target));
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // `state` changes after an edit (a sample fixed while backtracking): fetch again.
  }, [queryKey, days, state]);

  useTellClosed();
  useEffect(() => {
    // Escape closes this screen, unless a dialog on top of it (the file editor) takes it first.
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".modal-backdrop") && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps = useMemo(() => result?.steps ?? [], [result]);
  const target = steps[steps.length - 1];
  const targetRec = target ? asRecord(target.example) : null;
  // The field to follow: the one picked, else a field of the target with the most history.
  const follow = field ?? (targetRec ? defaultField(targetRec, steps) : null);
  const step = steps.find((s) => s.index === picked) ?? target;
  const before = step ? [...steps.slice(0, steps.indexOf(step))].reverse().find((s) => s.example) : undefined;
  const suspects = steps.filter((s) => s.recent);
  const readText = useMemo(() => textReader(result), [result]);
  // A git version: the recent window ends at its commit, and commits are told by date.
  const until = result?.until;
  const when = (iso: string) => (until ? new Date(iso).toLocaleDateString() : ago(iso));
  const windowText = until ? `in the ${result?.recentDays} days before this version` : `in the last ${result?.recentDays} days`;
  // One pin at a time: each sends the element's whole key code, so a second one before the reload would drop the first.
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const mayPin = !!mutate && !!state.can.editThis && !state.readOnly && !isExport();
  const pinFor = (f: BacktrackFile): PinControl | undefined => {
    const owner = mayPin && f.exists ? state.elements.find((e) => e.id === f.pinOwner) : undefined;
    if (!owner) return undefined;
    return {
      keyCode: owner.keyCode,
      busy,
      toggle: async (entry: KeyCodeEntry, remove: boolean) => {
        if (saving.current) return false;
        saving.current = true;
        setBusy(true);
        try {
          const keyCode = remove ? owner.keyCode.filter((k) => !sameEntry(k, entry)) : [...owner.keyCode, entry];
          return await mutate!(() => api.updateElement(owner.id, { keyCode }));
        } finally {
          saving.current = false;
          setBusy(false);
        }
      },
    };
  };
  const name = (id: string | null) => (id ? (state.elements.find((e) => e.id === id)?.name ?? id) : null);

  return (
    <div className="overlay-page backtrack" role="dialog" aria-modal="true" aria-label="Backtrack" data-testid="backtrack" data-allows-undo={mutate ? true : undefined}>
      <div className="overlay-page-head">
        <div className="overlay-page-title">
          <span className="panel-kind">Backtrack</span> <strong className="truncate">{result?.title ?? "…"}</strong>
        </div>
        <div className="row">
          <label className="small muted">
            Recent ={" "}
            <select
              value={custom ? CUSTOM : days}
              onChange={(e) => {
                setTypedBad(false);
                if (e.target.value === CUSTOM) {
                  setCustom(true);
                  setTyped(String(days));
                } else {
                  setCustom(false);
                  setDays(Number(e.target.value));
                }
              }}
              data-testid="backtrack-days"
            >
              {WINDOWS.map((d) => (
                <option key={d} value={d}>
                  last {d} days
                </option>
              ))}
              <option value={CUSTOM}>Custom…</option>
            </select>
          </label>
          {custom && (
            <>
              <input
                type="number"
                min={1}
                max={365}
                step={1}
                value={typed}
                aria-label="Days counted as recent (1 to 365)"
                aria-invalid={typedBad}
                data-testid="backtrack-days-custom"
                style={{ width: "5em" }}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setTypedBad(false);
                }}
                onKeyDown={(e) => e.key === "Enter" && applyTyped()}
                onBlur={applyTyped}
              />
              {typedBad && (
                <span className="small" role="alert" data-testid="backtrack-days-error" style={{ color: "var(--danger)" }}>
                  Type a whole number of days from 1 to 365.
                </span>
              )}
            </>
          )}
          <button className="primary" onClick={onClose} data-testid="backtrack-close">
            Close
          </button>
        </div>
      </div>
      {error && <div className="empty-note overlay-page-error">{error}</div>}
      {result && (
        <div className="backtrack-body">
          <div className="backtrack-steps panel-body" data-testid="backtrack-steps">
            {result.historyProblem && (
              <div className="empty-note" data-testid="backtrack-history-problem">
                Some history is missing. {result.historyProblem}
              </div>
            )}
            {suspects.length > 0 ? (
              <div className="backtrack-suspects" data-testid="backtrack-suspects">
                <strong>Changed {windowText}:</strong> {suspects.map((s) => `${s.index ? `${s.index}. ` : ""}${s.name}`).join(", ")}
              </div>
            ) : (
              <div className="muted small">
                {result.historyProblem ? "dp cannot say what changed on this path." : `Nothing on this path changed ${windowText}.`}
                {!result.historyProblem && !result.codeHistory && ` ${result.codeOff ?? "The code folder is not in a git repository, so code history is not shown."}`}
                {!result.historyProblem && !result.modelHistory && " The model is not in a git repository, so model history is not shown."}
              </div>
            )}
            <ol className="backtrack-list">
              {[...steps].reverse().map((s) => {
                const v = follow ? fieldOf(asRecord(s.example), follow) : null;
                return (
                  <li key={s.index}>
                    <button className={`${s.index === step?.index ? "on" : ""}${s.recent ? " recent" : ""}`} onClick={() => setPicked(s.index)} data-testid={`backtrack-step-${s.index}`}>
                      <span className="bt-num">{s.index === 0 ? "in" : s.index}</span>
                      <span className="bt-main">
                        <span className="bt-name">{s.name}</span>
                        <span className="muted small truncate">{name(s.elementId) ?? s.description}</span>
                        {follow && v && (
                          <code className="small truncate">
                            {v.key}: {show(v.value)}
                          </code>
                        )}
                      </span>
                      {s.recent && <span className="bt-badge">changed</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          {step && (
            <div className="backtrack-detail panel-body" data-testid="backtrack-detail">
              <h3 className="panel-title">
                {step.index === 0 ? "Data entering" : `Step ${step.index}`}: {step.name}
              </h3>
              {step.elementId && (
                <div className="small">
                  Done by{" "}
                  <button
                    className="link"
                    onClick={() => {
                      onClose();
                      onReveal(step.elementId!);
                    }}
                  >
                    {name(step.elementId)}
                  </button>
                  {step.description && <span className="muted"> · {step.description}</span>}
                </div>
              )}

              <h4>Data{step.format ? ` · ${step.format}` : ""}</h4>
              {step.example ? (
                <>
                  <SamplePayload text={step.example} previous={before?.example} testId="backtrack-sample" />
                  {asRecord(step.example) && (
                    <div className="backtrack-fields">
                      <span className="muted small">Follow a field back:</span>
                      {Object.keys(asRecord(step.example)!).map((k) => (
                        <button key={k} className={`chip${follow && norm(k) === norm(follow) ? " on" : ""}`} onClick={() => setField(k)}>
                          {k}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="empty-note">No sample for this step. Add one in the stage or flow step so this path can be followed.</div>
              )}
              {follow && <FieldHistory field={follow} steps={steps} onPick={setPicked} />}

              <h4>Code</h4>
              {result.codeOff && (
                <div className="empty-note" data-testid="backtrack-code-off">
                  {result.codeOff}
                </div>
              )}
              {!result.codeOff && step.files.length === 0 && <div className="empty-note">No code is mapped to {name(step.elementId) ?? "this step"}. Map files in its panel (Code section).</div>}
              {(result.codeOff ? [] : step.files).map((f) => (
                <CodeFileView
                  key={`${step.index}:${f.path}`}
                  file={f}
                  startsOpen={f === step.files.find((x) => x.exists && x.highlights.length > 0)}
                  readText={readText}
                  onOpenFile={onOpenFile}
                  pin={pinFor(f)}
                >
                  <Commits commits={f.commits} since={result.since} more={f.commitsInWindow - f.commits.length} when={when} />
                </CodeFileView>
              ))}

              <h4>Model history</h4>
              {step.modelChanges.length === 0 ? (
                <div className="muted small">
                  {result.historyProblem ? "Not known: some history is missing." : result.modelHistory ? "No commit changed this step in the model." : "The model is not in a git repository."}
                </div>
              ) : (
                <ul className="bt-commits">
                  {step.modelChanges.map((m, i) => (
                    <li key={`${m.sha}-${i}`} className={Date.parse(m.date) >= Date.parse(result.since) ? "recent" : ""}>
                      <span className="muted">{when(m.date)}</span> {m.what}{" "}
                      <span className="muted">
                        · {m.author}: “{m.subject}”
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A code file's commits inside the window (at most 3, newest first); `more` is how many others are in the window. */
function Commits({ commits, since, more, when }: { commits: CommitInfo[]; since: string; more: number; when(iso: string): string }) {
  if (!commits.length) return null;
  return (
    <ul className="bt-commits">
      {commits.map((c) => (
        <li key={c.sha} className={Date.parse(c.date) >= Date.parse(since) ? "recent" : ""}>
          <span className="muted">{when(c.date)}</span> {c.subject}{" "}
          <span className="muted">
            · {c.author} · {c.sha.slice(0, 7)}
          </span>
        </li>
      ))}
      {more > 0 && <li className="muted small">… and {more} more in this window</li>}
    </ul>
  );
}

/** One field's value in every step, from the first to the last: where it appeared and where it changed. */
function FieldHistory({ field, steps, onPick }: { field: string; steps: BacktrackStep[]; onPick(i: number): void }) {
  let prev: { value: unknown } | null = null;
  const rows = steps.map((s) => {
    const rec = asRecord(s.example);
    const v = fieldOf(rec, field);
    let mark: "appears" | "changed" | "same" | "absent" | "no data";
    if (!s.example || !rec) mark = "no data";
    else if (!v) mark = "absent";
    else if (!prev) mark = "appears";
    else mark = JSON.stringify(prev.value) === JSON.stringify(v.value) ? "same" : "changed";
    if (v) prev = v;
    else if (rec) prev = null;
    return { s, v, mark };
  });
  // Fields with a word in common, for a value that was renamed or computed from another (amountMinor → amount).
  const mine = new Set(words(field));
  const related = new Set<string>();
  for (const s of steps) {
    const rec = asRecord(s.example);
    if (rec) for (const k of Object.keys(rec)) if (norm(k) !== norm(field) && words(k).some((w) => mine.has(w))) related.add(k);
  }
  return (
    <div className="bt-field" data-testid="backtrack-field">
      <h4>“{field}” through the steps</h4>
      <table className="bt-table">
        <tbody>
          {rows.map(({ s, v, mark }) => (
            <tr key={s.index} className={mark} onClick={() => onPick(s.index)}>
              <td className="bt-num">{s.index === 0 ? "in" : s.index}</td>
              <td>{s.name}</td>
              <td>
                <code>{v ? show(v.value) : "—"}</code>
              </td>
              <td className="small">{mark === "same" ? "" : mark}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {related.size > 0 && <div className="muted small">Related fields: {[...related].join(", ")}</div>}
    </div>
  );
}
