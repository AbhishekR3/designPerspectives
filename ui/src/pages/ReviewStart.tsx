/**
 * The form that starts a design review (REC-05, Wave 31): what is reviewed, and what its rows are made of: dp's "Design review" list,
 * reference notes, accepted decisions, open findings and rules. Nothing is stored before "Start the review". The choices are the
 * server's, for the scope and the version shown; another scope loads them again, and the ticks that still have a row stay.
 *
 * "Ask BMO" (Wave 11) asks about the ticked problems or decisions and keeps nothing on the checklist. It can also be asked about a
 * diagram, a selection, a component or a draft's changes, which a review on the checklist cannot be about.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { askBlocked, askDecisionsLabel, askProblemsLabel, NOT_ASKED, ONLY_BMO_SCOPE, selectionLabel, type BmoPick, type ReviewPreset } from "../common/bmoReviewText";
import { SEVERITY_WORD } from "../common/findingsText";
import { useColours } from "../hooks/useTheme";
import { errorMessage } from "../common/notify";
import { plural } from "../common/plural";
import { firstPicks, reviewRequest, rowsOf, ruleChoiceNote, ruleGroups, scopeGroups, scopeTarget, type Picked, type PickedPart } from "../common/reviewText";
import { ruleTitle } from "../common/rulesText";
import type { BmoRequest } from "../hooks/useBmo";
import { useBusy } from "../panels/formParts";
import { REVIEW_ROWS_MAX, type AppState, type DesignReviewChoices, type DesignReviewRequest } from "../types";

/** Asking BMO from the form: what it can be asked about besides a system or a container, and the way to ask. */
export interface FormBmo {
  /** The part of the design chosen that only BMO can be asked about; null: the scope of the address. */
  pick: BmoPick | null;
  onPick(pick: BmoPick | null): void;
  /** The diagram under the page. */
  diagram: { key: string; title: string } | null;
  /** The boxes and lines selected when the person came here. */
  selected: string[];
  /** A draft is shown, so "what it changes" can be chosen. */
  changes: boolean;
  onAsk(title: string, request: BmoRequest): void;
}

interface Props {
  state: AppState;
  /** This person may start a review on the checklist. */
  canStart: boolean;
  /** Null: this person may not run BMO. */
  bmo: FormBmo | null;
  /** What the way in chose. */
  preset?: ReviewPreset;
  /** The system or container of the address; null: the whole model. */
  scope: string | null;
  /** Another scope was chosen: write it to the address. */
  onScope(id: string | null): void;
  /** Resolves whether the review was started; a refusal is shown. */
  onStart(body: DesignReviewRequest): Promise<boolean>;
  onOpenReference(): void;
}

export function ReviewStart({ state, scope, onScope, onStart, onOpenReference, canStart, bmo, preset }: Props) {
  const colours = useColours();
  const groups = useMemo(() => scopeGroups(state.elements), [state.elements]);
  // A component is no scope of a review on the checklist: only BMO can be asked about it.
  const component = bmo ? state.elements.find((e) => e.id === scope && e.kind === "component") : undefined;
  const known = scope === null || !!component || groups.some((g) => g.options.some((o) => o.id === scope));
  const selected = bmo?.selected ?? [];
  const pick = bmo?.pick && { diagram: !!bmo.diagram, refs: selected.length > 0, changes: bmo.changes }[bmo.pick] ? bmo.pick : null;
  const asked = !known || pick ? null : scope;
  /** Only BMO can be asked about what is chosen. */
  const bmoOnly = !!pick || !!component;
  /** Findings and rules are dp's own checks: only the rows of a started review are made of them. */
  const withChecks = canStart && !bmoOnly;
  /** The scope of the review on the checklist, which the choices are loaded for. */
  const listed = component ? null : asked;
  const [choices, setChoices] = useState<{ of: string; data: DesignReviewChoices } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  /** The decisions the way in asked for, as the first choices had them: BMO can be asked about them for any part. */
  const [wanted, setWanted] = useState<DesignReviewChoices["decisions"]>([]);
  const [busy, guard] = useBusy();
  const [retry, setRetry] = useState(0);

  const scopeField = useRef<HTMLSelectElement>(null);

  const of = JSON.stringify([state.model.ref, state.version, listed, retry]);
  useEffect(() => {
    let live = true;
    api.reviewChoices(listed).then(
      (data) => {
        if (!live) return;
        setChoices({ of, data });
        setError(null);
        // The first choices say what is ticked to begin with; later ones change no tick.
        setPicked((p) => p ?? firstPicks(data, preset?.decisions));
        setWanted((w) => (w.length ? w : data.decisions.filter((d) => preset?.decisions?.includes(d.id))));
      },
      (e) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
    // The preset is the way in's, and the form is mounted anew for another one.
  }, [of, listed, preset]);

  const data = choices?.data ?? null;
  const loading = !error && choices?.of !== of;
  const request = data && picked ? reviewRequest({ ...data, scope: scopeTarget(listed) }, picked) : null;
  // Findings and rules are not offered for a part only BMO looks at.
  const rows = data && request ? rowsOf(data, withChecks ? request : { ...request, findings: [], rules: [] }) : 0;
  const ready = !loading && !error && !bmoOnly && rows > 0 && rows <= REVIEW_ROWS_MAX;

  const problems = data && request ? [...(request.list ? data.list.map((r) => `list:${r.key}`) : []), ...request.notes.map((n) => `note:${n}`)] : [];
  const elsewhere = bmo && data ? wanted.filter((w) => !data.decisions.some((d) => d.id === w.id)) : [];
  const decisions = [...(request?.decisions ?? []), ...elsewhere.map((d) => d.id).filter((id) => picked?.decisions.has(id))];
  const offered = data ? [...data.decisions, ...elsewhere] : [];
  const part = pick === "diagram" ? { diagram: bmo!.diagram!.key } : pick === "refs" ? { refs: selected } : pick === "changes" ? { changes: true as const } : asked ? { element: asked } : null;
  const refs = pick === "refs" ? selected.length : 0;
  const asks = [
    { testId: "review-ask-bmo", task: "antipattern-review" as const, n: problems.length, label: askProblemsLabel(problems.length), more: { entries: problems } },
    { testId: "review-ask-bmo-decisions", task: "check-decisions" as const, n: decisions.length, label: askDecisionsLabel(decisions.length), more: { decisions } },
  ].filter((a) => a.n > 0);
  const shownAsks = asks.length ? asks : [{ testId: "review-ask-bmo", task: "antipattern-review" as const, n: 0, label: "Ask BMO", more: {} }];
  const whys = [...new Set(shownAsks.map((a) => askBlocked(!!part, a.n, refs)).filter((w) => w !== null))];

  const set = (part: PickedPart, ids: readonly string[], on: boolean) =>
    setPicked((p) => {
      if (!p) return p;
      const next = new Set(p[part]);
      for (const id of ids)
        if (on) next.add(id);
        else next.delete(id);
      return { ...p, [part]: next };
    });
  const tick = (part: PickedPart, id: string, label: ReactNode) => (
    <li key={id}>
      <label className="dreview-tick">
        <input type="checkbox" checked={!!picked?.[part].has(id)} onChange={(e) => set(part, [id], e.target.checked)} data-testid={`review-pick-${part}-${id}`} />
        <span>{label}</span>
      </label>
    </li>
  );

  return (
    <form
      className="dreview-start"
      aria-label={canStart ? "Start a review" : "Ask BMO about a part"}
      data-testid="review-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!request || !ready || !canStart) return;
        void guard(async () => {
          // Refused: what can be chosen may have changed, so it is loaded again. The ticks that still have a row stay.
          if (!(await onStart(request))) setRetry((n) => n + 1);
        });
      }}
    >
      <p className="muted">
        {canStart
          ? "A review is a list of rows, each a problem to look for. Look at the design, answer each row and note what you saw. The answers are kept with the checklist, for the team."
          : "Choose a part of the design and what to look for. BMO answers here only. The answer is gone when you close it: copy it if you need it."}
      </p>
      <label className="field dreview-scope">
        <span>What is reviewed</span>
        <select
          ref={scopeField}
          value={pick ? `bmo:${pick}` : component ? "bmo:element" : (asked ?? "")}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "bmo:element") return;
            const next = v.startsWith("bmo:") ? (v.slice(4) as BmoPick) : null;
            bmo?.onPick(next);
            onScope(next ? null : v || null);
          }}
          data-testid="review-scope"
        >
          <option value="">The whole model</option>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </optgroup>
          ))}
          {bmo && (bmo.diagram || selected.length > 0 || bmo.changes || component) && (
            <optgroup label="For BMO only">
              {component && <option value="bmo:element">The component {component.name}</option>}
              {bmo.diagram && <option value="bmo:diagram">The diagram: {bmo.diagram.title}</option>}
              {selected.length > 0 && <option value="bmo:refs">{selectionLabel(selected, (id) => state.elements.some((e) => e.id === id))}</option>}
              {bmo.changes && <option value="bmo:changes">What this draft changes</option>}
            </optgroup>
          )}
        </select>
      </label>
      {!known && (
        <p role="alert" data-testid="review-scope-unknown">
          “{scope}” is not a system or container of this version, so the whole model is chosen.
        </p>
      )}
      <p data-testid="review-version">
        <span className="muted">Version:</span> {state.model.ref === "main" ? "Main model" : state.model.title}
      </p>
      {error && (
        <p className="error" role="alert">
          Could not load what a review can hold: {error}{" "}
          <button
            type="button"
            className="small"
            onClick={() => {
              // The button goes with the error.
              scopeField.current?.focus();
              setError(null);
              setRetry((n) => n + 1);
            }}
            data-testid="review-choices-retry"
          >
            Try again
          </button>
        </p>
      )}
      {!data && !error && (
        <p className="muted" role="status">
          Loading…
        </p>
      )}
      {data && picked && request && (
        <>
          <Part title="Design review list" chosen={request.list ? data.list.length : 0} of={data.list.length} testId="list">
            <label className="dreview-tick">
              <input type="checkbox" checked={picked.list} onChange={(e) => setPicked({ ...picked, list: e.target.checked })} data-testid="review-pick-list" />
              <span>Add the {plural(data.list.length, "row")} of dp&apos;s own list</span>
            </label>
            <details>
              <summary>Show the rows</summary>
              <ul>
                {data.list.map((r) => (
                  <li key={r.key}>
                    <span className="muted small">{r.topic}:</span> {r.text}
                  </li>
                ))}
              </ul>
            </details>
          </Part>

          <Part
            title="Reference notes"
            chosen={request.notes.length}
            of={data.notes.length}
            testId="notes"
            onAll={(on) =>
              set(
                "notes",
                data.notes.map((n) => n.slug),
                on,
              )
            }
          >
            {data.notes.length === 0 ? (
              <p className="muted" data-testid="review-no-notes">
                The library has no notes yet.{" "}
                {state.can.reference && (
                  <>
                    “Add starter entries” on the{" "}
                    <button type="button" className="link" onClick={onOpenReference} data-testid="review-open-reference">
                      Reference notes
                    </button>{" "}
                    page brings a first set of patterns and anti-patterns.
                  </>
                )}
              </p>
            ) : (
              <details open>
                <summary>Choose notes</summary>
                <ul role="list" className="dreview-ticks">
                  {data.notes.map((n) =>
                    tick(
                      "notes",
                      n.slug,
                      <>
                        {n.title}
                        {(n.check || n.summary) && <span className="muted small dreview-about">{[n.check && "Pre-selected for review.", n.summary].filter(Boolean).join(" ")}</span>}
                      </>,
                    ),
                  )}
                </ul>
              </details>
            )}
          </Part>

          <Part
            title="Decisions"
            chosen={decisions.length}
            of={offered.length}
            testId="decisions"
            onAll={(on) =>
              set(
                "decisions",
                offered.map((d) => d.id),
                on,
              )
            }
          >
            {offered.length === 0 ? (
              <p className="muted">No accepted decision is about this.</p>
            ) : (
              <details open={!!preset?.decisions || undefined}>
                <summary>Choose decisions</summary>
                <ul role="list" className="dreview-ticks">
                  {offered.map((d) =>
                    tick(
                      "decisions",
                      d.id,
                      <>
                        {d.title}
                        {elsewhere.includes(d) && <span className="muted small dreview-about">For BMO only: it names nothing in this part.</span>}
                        {d.rules.length > 0 && <span className="muted small dreview-about">dp checks: {d.rules.map(ruleTitle).join(", ")}</span>}
                      </>,
                    ),
                  )}
                </ul>
              </details>
            )}
          </Part>

          {withChecks && (
            <>
              <Part
                title="Open findings"
                chosen={request.findings.length}
                of={data.findings.length}
                testId="findings"
                onAll={(on) =>
                  set(
                    "findings",
                    data.findings.map((f) => f.id),
                    on,
                  )
                }
              >
                {data.findings.length === 0 ? (
                  <p className="muted">No open finding is about this.</p>
                ) : (
                  <details>
                    <summary>Choose findings</summary>
                    <ul role="list" className="dreview-ticks">
                      {data.findings.map((f) =>
                        tick(
                          "findings",
                          f.id,
                          <>
                            <span className="finding-severity">
                              <span className="dot" style={{ background: colours.severity[f.severity] }} />
                              {SEVERITY_WORD[f.severity]}
                            </span>{" "}
                            {f.title}
                          </>,
                        ),
                      )}
                    </ul>
                  </details>
                )}
                {data.moreFindings > 0 && (
                  <p className="muted" data-testid="review-more-findings">
                    {plural(data.moreFindings, "more finding")} {data.moreFindings === 1 ? "is" : "are"} open here: the most serious ones are listed. Review a smaller part to choose among the rest.
                  </p>
                )}
              </Part>

              <Part
                title="Rules"
                chosen={request.rules.length}
                of={data.rules.length}
                testId="rules"
                onAll={(on) =>
                  set(
                    "rules",
                    data.rules.map((r) => r.id),
                    on,
                  )
                }
              >
                <details>
                  <summary>Choose rules</summary>
                  {ruleGroups(data.rules).map((g) => (
                    <fieldset key={g.label} className="dreview-rules">
                      <legend>{g.label}</legend>
                      <ul role="list" className="dreview-ticks">
                        {g.rules.map((r) => {
                          const note = ruleChoiceNote(r.state);
                          return tick(
                            "rules",
                            r.id,
                            <>
                              {r.title}
                              {note && <span className="muted small"> ({note})</span>}
                              {r.text !== r.title && <span className="muted small dreview-about">{r.text}</span>}
                            </>,
                          );
                        })}
                      </ul>
                    </fieldset>
                  ))}
                </details>
              </Part>
            </>
          )}

          {bmo && (
            <p className="muted" data-testid="review-ask-note">
              {canStart && "Start the review keeps the rows on the checklist, for the team to answer. Ask BMO shows its answer here only: nothing is added to the checklist unless you choose it."}
              {withChecks && (request.findings.length > 0 || request.rules.length > 0) && ` ${NOT_ASKED}`}
            </p>
          )}

          <div className="dreview-go">
            {/* Kept focusable (`aria-disabled`): it waits for the choices after a refused start, with the focus on it. */}
            {canStart && (
              <button type="submit" className="primary" aria-disabled={!ready || undefined} aria-busy={busy} aria-describedby="review-total" data-testid="review-start">
                Start the review
              </button>
            )}
            {bmo &&
              shownAsks.map((a, i) => {
                const why = askBlocked(!!part, a.n, refs);
                const off = loading || !!error || !!why;
                return (
                  <button
                    key={a.testId}
                    type="button"
                    className={canStart || i > 0 ? undefined : "primary"}
                    aria-disabled={off || undefined}
                    aria-describedby={why ? "review-ask-why" : undefined}
                    onClick={() => !off && part && bmo.onAsk(a.label, { task: a.task, ...part, ...a.more })}
                    data-testid={a.testId}
                  >
                    {a.label}
                  </button>
                );
              })}
            <span id="review-total" role="status" data-testid="review-total">
              {loading
                ? "Loading what fits this scope…"
                : !canStart
                  ? ""
                  : bmoOnly
                    ? ONLY_BMO_SCOPE
                    : rows > REVIEW_ROWS_MAX
                      ? `${rows} rows are chosen. A review can have at most ${REVIEW_ROWS_MAX}: take some ticks away.`
                      : rows === 0
                        ? "Nothing is chosen yet."
                        : `The review will have ${plural(rows, "row")}.`}
            </span>
            {/* There before its text, so that a reason that comes is read out. */}
            {bmo && (
              <span id="review-ask-why" className={!loading && whys.length ? "muted small dreview-why" : "visually-hidden"} role="status" data-testid="review-ask-why">
                {loading ? "" : whys.join(" ")}
              </span>
            )}
          </div>
        </>
      )}
    </form>
  );
}

/** One source of rows: how many are chosen, and all or none of them at once. */
function Part({ title, chosen, of, testId, onAll, children }: { title: string; chosen: number; of: number; testId: string; onAll?(on: boolean): void; children: ReactNode }) {
  return (
    <section className="dreview-part" aria-labelledby={`review-part-${testId}`} data-testid={`review-part-${testId}`}>
      <div className="dreview-part-head">
        <h2 id={`review-part-${testId}`}>{title}</h2>
        <span className="muted small" data-testid={`review-count-${testId}`}>
          {chosen} of {of} chosen
        </span>
        {onAll && of > 0 && (
          <>
            <button type="button" className="tiny" onClick={() => onAll(true)} aria-label={`All: ${title}`} data-testid={`review-all-${testId}`}>
              All
            </button>
            <button type="button" className="tiny" onClick={() => onAll(false)} aria-label={`None: ${title}`} data-testid={`review-none-${testId}`}>
              None
            </button>
          </>
        )}
      </div>
      {children}
    </section>
  );
}
