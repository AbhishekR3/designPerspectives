/**
 * Decision records (REC-04): a page over the diagram listing the decisions of the shown model version,
 * one decision's record, and its editor. Decisions are part of the model, so in a draft this shows and
 * edits the draft's decisions.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "../api";
import { CopyButton } from "../common/CopyButton";
import { Markdown } from "../common/Markdown";
import { confirmDialog } from "../common/dialogs";
import { dialogOpen, isTyping } from "../panels/formParts";
import { confirmScope, move } from "../common/unsavedRegistry";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Icon } from "../common/icons";
import { objectName } from "../common/objectName";
import { impactWords } from "../common/impactText";
import { errorMessage, notify, run } from "../common/notify";
import { plural } from "../common/plural";
import { isExport } from "../exportMode";
import { useLocalFiles } from "../common/LocalFiles";
import { DecisionEditor, type DecisionBody } from "./DecisionEditor";
import { FollowedSection, Violated, type Followed } from "./FollowedSection";
import { isViolated, namedRules } from "../common/followText";
import { useVersionAnswer } from "../hooks/useVersionAnswer";
import { AttachmentStrip } from "../common/Attachments";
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
  type DecisionLink,
  type DecisionStatus,
  type DecisionSummary,
  type ChecklistItem,
} from "../types";
import { EmptyNote } from "../common/Empty";

/** What a decision asks of the reader now (shared rules with the server's home summary). */
export const decisionFlags = (d: Parameters<typeof sharedFlags>[0], now: string) => sharedFlags(d, now);
/** Needs a look on the server's day `now` (the same rule for the top bar, the filter and the list). */
export const needsLook = (d: DecisionSummary, now: string) => decisionNeedsLook(d, now);

export function StatusBadge({ status }: { status: DecisionStatus }) {
  return <span className={`dec-status s-${status}`}>{DECISION_STATUS_LABEL[status]}</span>;
}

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
  /** A version or a diagram is being opened. */
  opening: boolean;
  /** The review form with these decisions ticked; absent where it is not offered. */
  onCheck?(ids: string[]): void;
  /** Ask BMO about one decision; absent for a person who may not run BMO. */
  onAskFollowed?(d: Decision): void;
  onOpenFindings?(): void;
  onOpenRule?(rule: string): void;
  onOpenDiagram(key: string): void;
}

export function DecisionsPage({ state, selected, onSelect, onClose, onReveal, onOpenFile, mutate, opening, onCheck, onAskFollowed, onOpenFindings, onOpenRule, onOpenDiagram }: Props) {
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
  // The decision being edited (its ID), so a decision opened for editing right after it is made stays in the editor.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId !== null && editingId === selected;
  const setEditing = (on: boolean) => setEditingId(on ? selected : null);
  const [creating, setCreating] = useState(false);
  const canEdit = !state.readOnly;
  // A person who may only propose: files a proposed decision, and changes or withdraws their own.
  const canPropose = !canEdit && !!state.can?.propose;
  const me = (state.me?.name ?? "").trim().toLowerCase();
  const isMine = (d: Decision) => canPropose && d.status === "proposed" && !!me && d.proposedBy.trim().toLowerCase() === me;
  // The editor is in this page's scope (`page:decisions`): another decision, a new one, the diagram or another version
  // leaves it and asks through the navigation gate; its own Cancel asks itself.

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

  useEffect(() => setEditingId(null), [state.model.ref]);

  // Escape, taken on the way down and only for the page's own focus (as on the Findings page). In the editor it is the
  // editor's Cancel, which asks first when something was changed; else it closes the page, but never from a field or the
  // New decision form.
  const root = useRef<HTMLDivElement>(null);
  const editorEscape = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t !== document.body && !root.current?.contains(t) && !t?.closest('[data-testid="open-decisions"]')) return;
      if (creating || t?.closest("[data-typing]")) return;
      if (editorEscape.current) editorEscape.current();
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

  const current = selected ? (all?.find((d) => d.id === selected) ?? null) : null;
  const currentSummary = selected ? summaries.find((d) => d.id === selected) : undefined;
  const counts = Object.fromEntries(DECISION_STATUSES.map((s) => [s, summaries.filter((d) => d.status === s).length])) as Record<DecisionStatus, number>;
  const needsLookCount = summaries.filter((d) => needsLook(d, state.today)).length;

  const save = async (id: string, body: DecisionBody) => {
    const ok = await mutate(() => api.updateDecision(id, body));
    if (ok) setEditing(false);
    return ok;
  };

  /** A record that is picked is shown, in place of the New decision form, which asks first when a title is typed (as its Cancel does). */
  const pick = async (id: string) => {
    if (creating) {
      if (!(await confirmScope("page:decisions"))) return;
      flushSync(() => setCreating(false));
    }
    if (id !== selected) void onSelect(id);
  };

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
          <button className="primary" onClick={() => void move({ page: "decisions" }, () => setCreating(true))} data-testid="decision-new">
            <Icon name="plus" size={14} /> {canEdit ? "New decision" : "Propose a decision"}
          </button>
        )}
      </header>

      <div className="dec-layout">
        <aside className="dec-list" aria-label="Decisions">
          <div className="dec-filters">
            <input type="search" placeholder="Search titles and text…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search decisions" data-testid="decisions-search" />
            <div className="dec-chips" role="group" aria-label="Status">
              <button className={`tiny${status === "all" ? " on" : ""}`} onClick={() => setStatus("all")}>
                All {summaries.length}
              </button>
              <button
                className={`tiny${status === "open" ? " on" : ""}`}
                onClick={() => setStatus("open")}
                title="Proposed, or asking for a look: a review date, deadline or trigger"
                data-testid="filter-attention"
              >
                Needs a look {needsLookCount}
              </button>
              {DECISION_STATUSES.filter((s) => counts[s]).map((s) => (
                <button key={s} className={`tiny${status === s ? " on" : ""}`} onClick={() => setStatus(s)} data-testid={`filter-${s}`}>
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
            <ul className="dec-items">
              {shown.map((d) => (
                <li key={d.file}>
                  <button className={`dec-item${d.id === selected ? " on" : ""}`} onClick={() => void pick(d.id)} data-testid={`decision-${d.id}`}>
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

        <section className="dec-detail" aria-live="polite">
          {loadError && <p className="error-text">Could not load the decisions: {loadError}</p>}
          {creating && (
            <NewDecision
              proposing={!canEdit}
              onCancel={() => setCreating(false)}
              onCreate={async (title, k) => {
                let id: string | null = null;
                const ok = await mutate(async () => {
                  id = (await api.createDecision(canEdit ? { title, kind: k } : { title, kind: k, status: "proposed" })).id;
                });
                if (ok && id) {
                  flushSync(() => setCreating(false)); // The form is saved: it is gone before the move, which would ask about it.
                  if (await onSelect(id)) setEditingId(id);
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
          {!creating && current && !current.error && !editing && (
            <DecisionRecord
              d={current}
              state={state}
              followed={followed}
              canEdit={canEdit}
              mine={isMine(current)}
              items={items}
              onOpenFile={onOpenFile}
              onEdit={() => setEditing(true)}
              onReveal={onReveal}
              onSelect={onSelect}
              onStatus={(s) => void mutate(() => api.setDecisionStatus(current.id, s))}
              onToggleTrigger={(i) => void save(current.id, { triggers: current.triggers.map((t, j) => (j === i ? { ...t, met: !t.met } : t)) })}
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
          {!creating && current && !current.error && editing && (
            <DecisionEditor
              key={current.id}
              d={current}
              state={state}
              all={all ?? []}
              items={items ?? []}
              canChecklist={!!state.can?.checklist}
              onChecklistChanged={() =>
                api.checklist().then(
                  (c) => setItems(c.items),
                  () => undefined,
                )
              }
              onCancel={() => {
                setEditing(false);
                // The focus goes back to the button that opened the editor, once that is there again.
                window.setTimeout(() => document.activeElement === document.body && root.current?.querySelector<HTMLElement>('[data-testid="decision-edit"]')?.focus(), 0);
              }}
              onSave={(body) => save(current.id, body)}
              onDiscard={() => setEditingId(null)}
              escapeRef={editorEscape}
            />
          )}
        </section>
      </div>
    </div>
  );
}

function NewDecision({ proposing, onCancel, onCreate }: { proposing: boolean; onCancel(): void; onCreate(title: string, kind: DecisionKind): Promise<void> }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<DecisionKind>("choice");
  const [busy, setBusy] = useState(false);
  const leave = useUnsavedGuard(title.trim() !== "", {
    scope: "page:decisions",
    message: "The new decision is not made yet.",
    fix: `Press “${proposing ? "Propose" : "Create"}”.`,
    onDiscard: onCancel,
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

/** `part`: the part of the record it is, for a way that leads to it (`common/spot.ts`). */
function Prose({ text, part }: { text: string; part?: string }) {
  return <Markdown text={text} links className="dec-prose" part={part} />;
}

/** The target of a link as shown: a code link keeps its lines. */
const linkTarget = (l: DecisionLink) => (l.kind === "code" && l.lines ? `${l.target}${l.lines.from === l.lines.to ? `:${l.lines.from}` : `:${l.lines.from}-${l.lines.to}`}` : l.target);

function LinksSection({ links, onOpenFile }: { links: DecisionLink[]; onOpenFile(path: string, lines?: { from: number; to: number }): void }) {
  const { canOpen } = useLocalFiles();
  return (
    <>
      <h3>Links</h3>
      <ul className="dec-links" data-testid="decision-links">
        {links.map((l, i) => {
          // The target stands once: beside a title of its own, else in the title's place.
          const target = linkTarget(l);
          const named = l.title.trim() !== l.target && l.title.trim() !== target;
          return (
            <li key={i} data-kind={l.kind} data-part={`links:${i}`}>
              {l.kind === "web" && (
                <a href={l.target} target="_blank" rel="noopener noreferrer" data-testid={`decision-link-${i}`}>
                  {named ? l.title : target}
                </a>
              )}
              {l.kind === "code" && (
                <button className="link" onClick={() => onOpenFile(l.target, l.lines)} title="Open the file in dp (read only)" data-testid={`decision-link-${i}`}>
                  {named ? l.title : target}
                </button>
              )}
              {l.kind !== "local" && named && <span className="muted small dec-link-target"> {target}</span>}
              {l.kind === "local" && named && <span data-testid={`decision-link-${i}`}>{l.title} </span>}
              {l.kind === "local" && !l.pathRemoved && (
                <>
                  <code className="small dec-link-path">{l.target}</code> <CopyButton text={l.target} label="Copy path" className="tiny" testId={`decision-link-copy-${i}`} />
                  {canOpen && !isExport() && (
                    <button
                      type="button"
                      className="tiny"
                      onClick={() => void run(() => api.openLocal(l.target))}
                      aria-label={`Open ${l.title || l.target} in its app`}
                      data-testid={`decision-link-open-${i}`}
                    >
                      Open
                    </button>
                  )}
                </>
              )}
              {l.kind === "local" && l.pathRemoved && (
                <span className="muted small dec-link-path" data-testid={`decision-link-name-${i}`} title="This snapshot keeps only the file name, not where the file is">
                  {l.target} (file name only)
                </span>
              )}
              {l.note && <span className="muted"> — {l.note}</span>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function AssumptionsSection({ d, items }: { d: Decision; items: ChecklistItem[] | null }) {
  // An export without the checklist (the default) answers with no item at all: that says nothing about the item cited here.
  if (isExport() && items?.length === 0)
    return (
      <>
        <h3>Assumptions</h3>
        <p className="muted" data-testid="decision-assumptions">
          This decision rests on {plural(d.assumptions.length, "item")} of the checklist. No item of the checklist is part of this snapshot.
        </p>
      </>
    );
  return (
    <>
      <h3>Assumptions</h3>
      <div className="dec-assumptions" data-testid="decision-assumptions">
        {d.assumptions.map((id) => {
          const item = items?.find((x) => x.id === id);
          const wrong = d.assumptionsWrong?.includes(id) || item?.status === "wrong";
          return (
            <span key={id} className={`chip dec-assumption${wrong ? " wrong" : ""}`} data-testid={`decision-assumption-${id}`}>
              {item ? item.text : items ? <em>Not in the checklist</em> : id}
              {wrong && (
                <strong className="dec-wrong">
                  <Icon name="warning" size={12} /> Marked wrong
                </strong>
              )}
            </span>
          );
        })}
      </div>
    </>
  );
}

function DecisionRecord({
  d,
  state,
  followed,
  canEdit,
  mine,
  items,
  onOpenFile,
  onEdit,
  onReveal,
  onSelect,
  onStatus,
  onToggleTrigger,
  onDelete,
}: {
  d: Decision;
  state: AppState;
  followed: Followed;
  canEdit: boolean;
  /** A person who may only propose, and this is their own proposed decision. */
  mine: boolean;
  items: ChecklistItem[] | null;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  onEdit(): void;
  onReveal(id: string): void;
  onSelect(id: string): void;
  onStatus(s: DecisionStatus): void;
  onToggleTrigger(i: number): void;
  onDelete(): void;
}) {
  const title = (id: string) => state.decisions.find((x) => x.id === id)?.title;
  const flags = decisionFlags(state.decisions.find((x) => x.id === d.id) ?? { ...d, triggers: { open: 0, met: d.triggers.filter((t) => t.met).length } }, state.today);
  const conditional = d.kind === "conditional";
  const violated = d.status === "accepted" && isViolated(followed.checks.get(d.id));
  return (
    <article className="dec-record" data-spot={`decision:${d.id}`} data-testid="decision-record">
      <div className="dec-record-top">
        <span className="dec-num">{d.id}</span>
        <StatusBadge status={d.status} />
        <span className="muted">{DECISION_KIND_INFO[d.kind].label}</span>
        <span className="grow" />
        {canEdit && (
          <div className="dec-record-actions">
            {d.status === "proposed" && (
              <>
                <button className="small" onClick={() => onStatus("accepted")} data-testid="decision-accept">
                  <Icon name="check" size={14} /> Accept
                </button>
                <button className="small ghost" onClick={() => onStatus("rejected")} data-testid="decision-reject">
                  Reject
                </button>
              </>
            )}
            {d.status === "accepted" && (
              <button className="small ghost" onClick={() => onStatus("deprecated")} title="No longer applies, and nothing replaces it" data-testid="decision-deprecate">
                Deprecate
              </button>
            )}
            <button className="small" onClick={onEdit} data-testid="decision-edit">
              <Icon name="edit" size={14} /> Edit
            </button>
            <button className="small ghost icon" onClick={onDelete} title="Delete this decision" aria-label="Delete this decision" data-testid="decision-delete">
              <Icon name="trash" size={14} />
            </button>
          </div>
        )}
        {mine && (
          <>
            <button className="small" onClick={onEdit} data-testid="decision-edit">
              <Icon name="edit" size={14} /> Edit
            </button>
            <button className="small ghost" onClick={onDelete} title="Take this proposal back" data-testid="decision-delete">
              Withdraw
            </button>
          </>
        )}
      </div>
      <h2 className="dec-title" data-part="title">
        {d.title}
      </h2>
      {(violated || flags.some((f) => f.tone === "warn")) && (
        <div className="dec-flags big">
          {violated && <Violated />}
          {flags
            .filter((f) => f.tone === "warn")
            .map((f) => (
              <span key={f.text} className="dec-flag">
                <Icon name="warning" size={12} /> {f.text}
              </span>
            ))}
        </div>
      )}
      <dl className="dec-meta">
        <dt>Date</dt>
        <dd>{d.date || "—"}</dd>
        {d.deciders.length > 0 && (
          <>
            <dt>Decided by</dt>
            <dd data-part="deciders">{d.deciders.join(", ")}</dd>
          </>
        )}
        {d.proposedBy && (
          <>
            <dt>Proposed by</dt>
            <dd data-part="proposedBy" data-testid="decision-proposed-by">
              {d.proposedBy}
            </dd>
          </>
        )}
        {d.reviewBy && (
          <>
            <dt>Review by</dt>
            <dd>{d.reviewBy}</dd>
          </>
        )}
        {d.decideBy && (
          <>
            <dt>Decide by</dt>
            <dd>{d.decideBy}</dd>
          </>
        )}
        {d.expires && (
          <>
            <dt>Expires</dt>
            <dd>{d.expires}</dd>
          </>
        )}
        {d.appliesTo && (
          <>
            <dt>Applies to</dt>
            <dd data-part="appliesTo">{d.appliesTo}</dd>
          </>
        )}
        {d.supersedes.length > 0 && (
          <>
            <dt>Replaces</dt>
            <dd>
              {d.supersedes.map((s) => (
                <button key={s} className="link dec-ref" onClick={() => onSelect(s)}>
                  {s} {title(s)}
                </button>
              ))}
            </dd>
          </>
        )}
        {d.supersededBy.length > 0 && (
          <>
            <dt>Replaced by</dt>
            <dd>
              {d.supersededBy.map((s) => (
                <button key={s} className="link dec-ref" onClick={() => onSelect(s)}>
                  {s} {title(s)}
                </button>
              ))}
            </dd>
          </>
        )}
        {d.tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd data-part="tags">
              {d.tags.map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      {d.affects.length > 0 && (
        <div className="dec-about">
          <span className="muted small">About</span>
          {d.affects.map((id) => {
            const name = objectName(state, id);
            return name ? (
              <button key={id} className="chip link-chip" onClick={() => onReveal(id)} title="Show on the diagram" data-testid={`decision-about-${id}`}>
                {name}
              </button>
            ) : (
              <span key={id} className="chip gone" title="Not in this version of the model">
                {id} (removed)
              </span>
            );
          })}
        </div>
      )}
      {d.extra
        .filter((s) => !s.heading)
        .map((s, i) => (
          <Prose key={i} text={s.body} part={`extra:${d.extra.indexOf(s)}`} />
        ))}
      <h3>Context</h3>
      {d.context ? <Prose text={d.context} part="context" /> : <EmptyNote>Not written yet.</EmptyNote>}
      <h3>{d.kind === "deferred" ? "Where it stands" : "Decision"}</h3>
      {d.decision ? <Prose text={d.decision} part="decision" /> : <EmptyNote>Not written yet.</EmptyNote>}
      {d.alternatives.length > 0 && (
        <>
          <h3>{conditional ? "What we would choose instead, and when" : "Alternatives considered"}</h3>
          <div className="dec-alts">
            {d.alternatives.map((a, i) => (
              <div key={a.name} className="dec-alt" data-part={`alternatives:${i}`} data-testid="decision-alternative">
                <div className="dec-alt-name">{a.name}</div>
                {a.notes && <Prose text={a.notes} />}
                {a.whyNot && (
                  <p>
                    <span className="muted">Why not now: </span>
                    {a.whyNot}
                  </p>
                )}
                {a.wouldChooseIf.length > 0 && (
                  <>
                    <div className="muted">We would choose it if:</div>
                    <ul>
                      {a.wouldChooseIf.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      {d.consequences && (
        <>
          <h3>Consequences</h3>
          <Prose text={d.consequences} part="consequences" />
        </>
      )}
      {(d.impacts.length > 0 || d.impactsRaw !== undefined) && (
        <>
          <h3>Expected impact</h3>
          {d.impactsRaw === undefined ? (
            <p data-part="impacts" data-testid="decision-impacts">
              {impactWords(d.impacts)}
            </p>
          ) : (
            <p data-part="impacts" data-testid="decision-impacts">
              This cannot be read as a list: <code>{d.impactsRaw}</code>
            </p>
          )}
        </>
      )}
      {d.compliance && (
        <>
          <h3>Compliance</h3>
          <Prose text={d.compliance} part="compliance" />
        </>
      )}
      {d.status === "accepted" && !isExport() && <FollowedSection d={d} state={state} canEdit={canEdit || mine} followed={followed} onReveal={onReveal} />}
      {d.assumptions.length > 0 && <AssumptionsSection d={d} items={items} />}
      {d.links.length > 0 && <LinksSection links={d.links} onOpenFile={onOpenFile} />}
      {(d.attachments?.length ?? 0) > 0 && (
        <>
          <h3>Attachments</h3>
          <div data-part="attachments">
            <AttachmentStrip items={d.attachments} />
          </div>
        </>
      )}
      {d.triggers.length > 0 && (
        <>
          <h3>Revisit when</h3>
          <ul className="dec-triggers">
            {d.triggers.map((t, i) => (
              <li key={i} className={t.met ? "met" : ""} data-part={`triggers:${i}`}>
                <label>
                  <input type="checkbox" checked={t.met} disabled={!canEdit} onChange={() => onToggleTrigger(i)} data-testid={`decision-trigger-${i}`} />
                  <span>{t.text}</span>
                </label>
                {t.alternative && <span className="muted small"> → {t.alternative}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {d.extra
        .filter((s) => s.heading)
        .map((s) => (
          <div key={s.heading} data-part={`extra:${d.extra.indexOf(s)}`}>
            <h3>{s.heading}</h3>
            <Prose text={s.body} />
          </div>
        ))}
      <p className="muted small dec-file">
        <Icon name="file" size={12} /> architecture/decisions/{d.file}
      </p>
    </article>
  );
}
