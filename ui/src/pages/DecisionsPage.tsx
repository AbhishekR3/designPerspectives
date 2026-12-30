/**
 * Decision records (REC-04): a page over the diagram listing the decisions of the shown model version, with
 * one of them as a document (`DecisionDocument.tsx`). Decisions are part of the model, so in a draft this shows
 * and edits the draft's decisions.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { api } from "../api";
import { confirmDialog } from "../common/dialogs";
import { dialogOpen, isTyping } from "../panels/formParts";
import { confirmScope, move } from "../common/unsavedRegistry";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Icon } from "../common/icons";
import { objectName } from "../common/objectName";
import { errorMessage, notify } from "../common/notify";
import { isExport } from "../exportMode";
import { DecisionDocument, StatusBadge } from "./DecisionDocument";
import { Violated, type Followed } from "./FollowedSection";
import { isViolated, namedRules } from "../common/followText";
import { useVersionAnswer } from "../hooks/useVersionAnswer";
import { decisionFlags as sharedFlags, decisionNeedsLook } from "../../../src/shared/decisionAlerts";
import {
  BMO_REVIEW_LIMITS,
  DECISION_KIND_INFO,
  DECISION_KINDS,
  DECISION_STATUS_LABEL,
  DECISION_STATUSES,
  type AppState,
  type Decision,
  type DecisionKind,
  type DecisionStatus,
  type DecisionSummary,
  type ChecklistItem,
} from "../types";
import { EmptyNote } from "../common/Empty";

/** What a decision asks of the reader now (shared rules with the server's home summary). */
export const decisionFlags = (d: Parameters<typeof sharedFlags>[0], now: string) => sharedFlags(d, now);
/** Needs a look on the server's day `now` (the same rule for the top bar, the filter and the list). */
export const needsLook = (d: DecisionSummary, now: string) => decisionNeedsLook(d, now);

export { StatusBadge };

interface Props {
  state: AppState;
  /** The selected decision's ID (from the URL), or null. */
  selected: string | null;
  /** Show another decision (or the list); resolves whether the move went ahead. `app`: the page moves on its own (no question). */
  onSelect(id: string | null, opts?: { app?: boolean }): Promise<boolean>;
  onClose(): void;
  /** Show an element or relationship on its diagram (closes the page). */
  onReveal(id: string): void;
  /** Open a file of the repository in dp, for reading only, at a line range. */
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  /** Load the model again as it is stored now. */
  refresh(): Promise<unknown>;
  /** A version or a diagram is being opened. */
  opening: boolean;
  /** The review form with these decisions ticked; absent where it is not offered. */
  onCheck?(ids: string[]): void;
  /** Ask BMO about one decision; absent for a person who may not run BMO. */
  onAskFollowed?(d: Decision): void;
  onOpenFindings?(): void;
  onOpenRule?(rule: string): void;
  onOpenDiagram(key: string): void;
  /** A form that stands in the place of what this page shows is left, which asks first when something is typed in it. Set while the page is there; the answer: whether it is gone. */
  leaveForm?: MutableRefObject<(() => Promise<boolean>) | null>;
}

export function DecisionsPage({
  state,
  selected,
  onSelect,
  onClose,
  onReveal,
  onOpenFile,
  mutate,
  refresh,
  opening,
  onCheck,
  onAskFollowed,
  onOpenFindings,
  onOpenRule,
  onOpenDiagram,
  leaveForm,
}: Props) {
  const [all, setAll] = useState<Decision[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<DecisionStatus | "open" | "all">("all");
  const [kind, setKind] = useState<DecisionKind | "">("");
  // The topic filter: a tag and an affected object (kept in state, not in the address).
  const [tag, setTag] = useState("");
  const [about, setAbout] = useState("");
  // The checklist's items, for the assumptions a decision cites.
  const [items, setItems] = useState<ChecklistItem[] | null>(null);
  // A decision that was just made here or elsewhere: the focus goes to the first part that is not written yet, once it is on screen.
  const [emptyId, setEmptyId] = useState<string | null>(selected);
  const [creating, setCreating] = useState(false);
  const canEdit = !state.readOnly;
  // A person who may only propose: files a proposed decision, and changes or withdraws their own.
  const canPropose = !canEdit && !!state.can?.propose;
  const me = (state.me?.name ?? "").trim().toLowerCase();
  const isMine = (d: Decision) => canPropose && d.status === "proposed" && !!me && d.proposedBy.trim().toLowerCase() === me;
  // The open part of a decision is in this page's scope (`page:decisions`): another decision, a new one, the diagram or another
  // version leaves it and asks through the navigation gate, and so does another part; its own Cancel asks itself.

  // The full records; reloaded whenever the model (or its version) changes.
  useEffect(() => {
    let live = true;
    api
      .decisions()
      .then((d) => live && (setAll(d), setLoadError(null)))
      .catch((e) => live && setLoadError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [state.version]);

  useEffect(() => {
    let live = true;
    api.checklist().then(
      (c) => live && setItems(c.items),
      () => live && setItems(null),
    );
    return () => {
      live = false;
    };
  }, [state.version]);

  // Escape, taken on the way down and only for the page's own focus (as on the Findings page). It cancels the part that is
  // open, which asks first when a text with a Save button was changed; else it closes the page, but never from a field, the
  // New decision form or an open menu. The help card lies over the page, so it is closed first.
  const root = useRef<HTMLDivElement>(null);
  const partEscape = useRef<(() => void) | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || dialogOpen() || document.querySelector(".help-card")) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== document.body && !root.current?.contains(t) && !t?.closest('[data-testid="open-decisions"]')) return;
      if (creating || root.current?.querySelector('[role="menu"]')) return;
      if (partEscape.current) partEscape.current();
      else if (isTyping(t)) return;
      else onClose();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [creating, onClose]);

  const summaries = state.decisions;
  // Asked only while a decision here names a rule, and never in a static export.
  const named = !isExport() && (all ?? []).some((d) => d.status === "accepted" && namedRules(d.compliance).length > 0);
  const compliance = useVersionAnswer(state, "/decisions/compliance", api.decisionCompliance, named, opening);
  const checks = useMemo(() => new Map((named ? (compliance.data?.decisions ?? []) : []).map((d) => [d.id, d.dp])), [named, compliance.data]);
  const violated = (d: { id: string; status: DecisionStatus }) => d.status === "accepted" && isViolated(checks.get(d.id));
  const followed: Followed = { checks, error: compliance.error, retry: compliance.reload, onAsk: onAskFollowed, onOpenFindings, onOpenRule, onOpenDiagram };
  const accepted = summaries.filter((d) => d.status === "accepted" && !d.error).map((d) => d.id);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const full = new Map((all ?? []).map((d) => [d.id, d]));
    return summaries
      .filter((d) => (status === "all" ? true : status === "open" ? needsLook(d, state.today) : d.status === status))
      .filter((d) => !kind || d.kind === kind)
      .filter((d) => !tag || d.tags.includes(tag))
      .filter((d) => !about || d.affects.includes(about))
      .filter((d) => {
        if (!q) return true;
        const f = full.get(d.id);
        const hay = [d.id, d.title, ...d.tags, ...(f ? [f.context, f.decision, ...f.alternatives.map((a) => a.name)] : [])].join(" ").toLowerCase();
        return hay.includes(q);
      })
      .slice()
      .reverse(); // newest number first
  }, [summaries, all, query, status, kind, tag, about, state.today]);
  const allTags = useMemo(() => [...new Set(summaries.flatMap((d) => d.tags))].sort((a, b) => a.localeCompare(b)), [summaries]);
  const allAffected = useMemo(
    () => [...new Set(summaries.flatMap((d) => d.affects))].map((id) => ({ id, name: objectName(state, id) ?? `${id} (removed)` })).sort((a, b) => a.name.localeCompare(b.name)),
    [summaries, state],
  );

  const currentSummary = selected ? summaries.find((d) => d.id === selected) : undefined;
  // Not one that was just deleted: the full records come after the list.
  const current = currentSummary ? (all?.find((d) => d.id === selected) ?? null) : null;
  const counts = Object.fromEntries(DECISION_STATUSES.map((s) => [s, summaries.filter((d) => d.status === s).length])) as Record<DecisionStatus, number>;
  const needsLookCount = summaries.filter((d) => needsLook(d, state.today)).length;

  const mayChange = !!current && (canEdit || isMine(current));
  // Not for a decision that is picked in the list: the focus stays there. Nor when the person went on to something else meanwhile.
  const focusEmpty = !!current && !current.error && emptyId === current.id && mayChange && !current.context && !current.decision;
  const onFocused = useCallback(() => setEmptyId(null), []);
  useEffect(() => {
    if (emptyId !== null && (emptyId !== selected || (current && !focusEmpty))) setEmptyId(null);
  }, [emptyId, selected, current, focusEmpty]);

  // Another decision or version takes the place of the document, or the document that of the form for a new one: when what had the focus went away with it
  // (a link in the text, a commit, a button of the form), the focus goes to the title of what is shown now.
  const place = `${state.model.ref}|${selected}|${creating}`;
  const placeBefore = useRef(place);
  useEffect(() => {
    if (placeBefore.current === place) return;
    placeBefore.current = place;
    if (document.activeElement && document.activeElement !== document.body) return;
    const title = root.current?.querySelector<HTMLElement>(".dec-title") ?? root.current?.querySelector("h1");
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [place]);

  /** The New decision form makes room for the record, and asks first when a title is typed (as its Cancel does). */
  const leaveNew = async (): Promise<boolean> => {
    if (!creating) return true;
    if (!(await confirmScope("page:decisions"))) return false;
    flushSync(() => setCreating(false));
    return true;
  };
  const pick = async (id: string) => {
    if ((await leaveNew()) && id !== selected) void onSelect(id);
  };
  useEffect(() => {
    if (!leaveForm) return;
    leaveForm.current = leaveNew;
    return () => void (leaveForm.current = null);
  });
  // A link, the search, Back or Forward: the address says what is shown, and that is not this form (one with a title was asked about).
  useEffect(() => setCreating(false), [selected]);

  return (
    <div ref={root} className="page" data-testid="decisions-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="decisions-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1>
          Decisions <span className="muted">{summaries.length}</span>
        </h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <span className="grow" />
        {onCheck && accepted.length > 0 && (
          <button
            onClick={() => onCheck(accepted.slice(0, BMO_REVIEW_LIMITS.asked))}
            title={`Start a review with the ${accepted.length > BMO_REVIEW_LIMITS.asked ? `first ${BMO_REVIEW_LIMITS.asked} ` : ""}accepted decisions ticked`}
            data-testid="decisions-check"
          >
            Check decisions
          </button>
        )}
        {(canEdit || canPropose) && (
          <button ref={newButton} className={creating ? undefined : "primary"} onClick={() => void move({ page: "decisions" }, () => setCreating(true))} data-testid="decision-new">
            <Icon name="plus" size={14} /> {canEdit ? "New decision" : "Propose a decision"}
          </button>
        )}
      </header>

      <div className="dec-layout">
        <aside className="dec-list" aria-label="Decisions">
          <div className="dec-filters">
            <input type="search" placeholder="Search titles and text…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search decisions" data-testid="decisions-search" />
            <div className="dec-chips" role="group" aria-label="Status">
              <button className={`tiny${status === "all" ? " on" : ""}`} aria-pressed={status === "all"} onClick={() => setStatus("all")}>
                All {summaries.length}
              </button>
              <button
                className={`tiny${status === "open" ? " on" : ""}`}
                aria-pressed={status === "open"}
                onClick={() => setStatus("open")}
                title="Proposed, or asking for a look: a review date, deadline or trigger"
                data-testid="filter-attention"
              >
                Needs a look {needsLookCount}
              </button>
              {DECISION_STATUSES.filter((s) => counts[s]).map((s) => (
                <button key={s} className={`tiny${status === s ? " on" : ""}`} aria-pressed={status === s} onClick={() => setStatus(s)} data-testid={`filter-${s}`}>
                  {DECISION_STATUS_LABEL[s]} {counts[s]}
                </button>
              ))}
            </div>
            <select value={kind} onChange={(e) => setKind(e.target.value as DecisionKind | "")} aria-label="Kind" data-testid="filter-kind">
              <option value="">Every kind</option>
              {DECISION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {DECISION_KIND_INFO[k].label}
                </option>
              ))}
            </select>
            {allTags.length > 0 && (
              <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag" data-testid="filter-tag">
                <option value="">Every tag</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            )}
            {allAffected.length > 0 && (
              <select value={about} onChange={(e) => setAbout(e.target.value)} aria-label="About" data-testid="filter-about">
                <option value="">About any object</option>
                {allAffected.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {shown.length === 0 ? (
            <EmptyNote pad testId="decisions-empty">
              {summaries.length ? "No decision matches." : "No decisions recorded yet."}
            </EmptyNote>
          ) : (
            <ul className="dec-items" role="list">
              {shown.map((d) => (
                <li key={d.file}>
                  <button
                    className={`dec-item${d.id === selected ? " on" : ""}`}
                    aria-current={d.id === selected ? "true" : undefined}
                    onClick={() => void pick(d.id)}
                    data-testid={`decision-${d.id}`}
                  >
                    <span className="dec-item-top">
                      <span className="dec-num">{d.id}</span>
                      <StatusBadge status={d.status} />
                      <span className="muted small">{DECISION_KIND_INFO[d.kind]?.label}</span>
                      <span className="grow" />
                      <span className="muted small dec-item-date">{d.date}</span>
                    </span>
                    <span className="dec-item-title">{d.title}</span>
                    {(violated(d) || decisionFlags(d, state.today).some((f) => f.tone === "warn")) && (
                      <span className="dec-flags">
                        {violated(d) && <Violated />}
                        {decisionFlags(d, state.today)
                          .filter((f) => f.tone === "warn")
                          .map((f) => (
                            <span key={f.text} className="dec-flag">
                              <Icon name="warning" size={12} /> {f.text}
                            </span>
                          ))}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="dec-detail">
          {/* What is shown, and a status that changes, in words: not the whole document, which a screen reader goes through itself. */}
          <p className="visually-hidden" role="status">
            {!creating && current && !current.error && `Decision ${current.id}, ${current.title}: ${DECISION_STATUS_LABEL[current.status]}`}
          </p>
          {loadError && <p className="error-text">Could not load the decisions: {loadError}</p>}
          {creating && (
            <NewDecision
              proposing={!canEdit}
              onDiscard={() => setCreating(false)}
              onCancel={() => {
                newButton.current?.focus();
                setCreating(false);
              }}
              onCreate={async (title, k) => {
                let id: string | null = null;
                const ok = await mutate(async () => {
                  id = (await api.createDecision(canEdit ? { title, kind: k } : { title, kind: k, status: "proposed" })).id;
                });
                if (ok && id) {
                  flushSync(() => setCreating(false)); // The form is saved: it is gone before the move, which would ask about it.
                  if (await onSelect(id)) setEmptyId(id);
                }
              }}
            />
          )}
          {!creating && !selected && <DecisionsIntro state={state} onSelect={onSelect} />}
          {!creating && selected && !currentSummary && <EmptyNote>There is no decision {selected} in this version of the model.</EmptyNote>}
          {!creating && currentSummary?.error && (
            <div className="dec-record">
              <h2>{currentSummary.file}</h2>
              <p className="error-text" data-testid="decision-error">
                This file cannot be read: {currentSummary.error}. Fix it in a text editor; it is not changed here.
              </p>
            </div>
          )}
          {!creating && current && !current.error && (
            <DecisionDocument
              key={`${state.model.ref}|${current.file}`}
              d={current}
              state={state}
              all={all ?? []}
              items={items}
              followed={followed}
              canEdit={canEdit}
              mine={isMine(current)}
              focusEmpty={focusEmpty}
              onFocused={onFocused}
              onOpenFile={onOpenFile}
              onReveal={onReveal}
              onSelect={(id) => void onSelect(id)}
              onChecklistChanged={() =>
                api.checklist().then(
                  (c) => setItems(c.items),
                  () => undefined,
                )
              }
              onFresh={(d) => setAll((now) => now && now.map((x) => (x.id === d.id ? d : x)))}
              mutate={mutate}
              refresh={refresh}
              opening={opening}
              escapeRef={partEscape}
              onDelete={async () => {
                const yes = await confirmDialog({
                  title: `Delete decision ${current.id}?`,
                  message: `"${current.title}" and its file are removed. Decisions that replace it no longer point to it.`,
                  confirmLabel: "Delete",
                  danger: true,
                });
                if (yes && (await mutate(() => api.deleteDecision(current.id)))) {
                  notify.success(`Deleted decision ${current.id}.`);
                  void onSelect(null, { app: true });
                }
              }}
            />
          )}
        </section>
      </div>
    </div>
  );
}

/** `onDiscard`: the form is left for something else. `onCancel`: its own button, and the page is as it was before. */
function NewDecision({ proposing, onDiscard, onCancel, onCreate }: { proposing: boolean; onDiscard(): void; onCancel(): void; onCreate(title: string, kind: DecisionKind): Promise<void> }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<DecisionKind>("choice");
  const [busy, setBusy] = useState(false);
  const leave = useUnsavedGuard(title.trim() !== "", {
    scope: "page:decisions",
    message: "The new decision is not made yet.",
    fix: `Press “${proposing ? "Propose" : "Create"}”.`,
    onDiscard,
  });
  return (
    <form
      className="dec-new"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim() || busy) return;
        setBusy(true);
        void onCreate(title.trim(), kind).finally(() => setBusy(false));
      }}
      data-testid="decision-new-form"
    >
      <h2>{proposing ? "Propose a decision" : "New decision"}</h2>
      <label className="field">
        <span>Title</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Build statements in a nightly batch" data-testid="decision-new-title" />
      </label>
      <div className="field">
        <span>Kind</span>
        <div className="dec-kinds" role="radiogroup" aria-label="Kind">
          {DECISION_KINDS.map((k) => (
            <label key={k} className={`dec-kind${kind === k ? " on" : ""}`}>
              <input type="radio" name="dec-kind" value={k} checked={kind === k} onChange={() => setKind(k)} data-testid={`decision-new-kind-${k}`} />
              <strong>{DECISION_KIND_INFO[k].label}</strong>
              <span className="muted small">{DECISION_KIND_INFO[k].hint}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="row end">
        <button type="button" className="ghost" onClick={() => void leave().then((ok) => ok && onCancel())} data-testid="decision-new-cancel">
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!title.trim() || busy} data-testid="decision-new-create">
          {proposing ? "Propose" : "Create"}
        </button>
      </div>
    </form>
  );
}

/** Shown when no decision is selected: what the kinds are for, and what needs a look. */
function DecisionsIntro({ state, onSelect }: { state: AppState; onSelect(id: string): void }) {
  const look = state.decisions.filter((d) => needsLook(d, state.today));
  return (
    <div className="dec-intro">
      <h2>Why the architecture is the way it is</h2>
      <p className="muted">
        A decision records what was chosen, what else was considered and why not, and what would change the answer. Each one is a Markdown file in <code>architecture/decisions/</code>, reviewed and
        versioned with the model.
      </p>
      {look.length > 0 && (
        <>
          <h3>Needs a look</h3>
          <ul className="dec-look">
            {look.map((d) => (
              <li key={d.file}>
                <button className="link" onClick={() => onSelect(d.id)}>
                  {d.id} {d.title}
                </button>{" "}
                <span className="muted small">{(decisionFlags(d, state.today).find((f) => f.tone === "warn") ?? decisionFlags(d, state.today)[0])?.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Kinds of decision</h3>
      <dl className="dec-kind-list">
        {DECISION_KINDS.map((k) => (
          <div key={k}>
            <dt>{DECISION_KIND_INFO[k].label}</dt>
            <dd className="muted">{DECISION_KIND_INFO[k].hint}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
