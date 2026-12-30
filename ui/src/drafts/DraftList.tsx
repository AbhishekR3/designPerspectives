/** The drafts list in the sidebar, the strip above the canvas, and the new / rename draft form. */
import { plural } from "../common/plural";
import { applyNote, draftTip, gitRefs } from "../common/versions";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { promptDialog } from "../common/dialogs";
import { errorMessage } from "../common/notify";
import { Modal } from "../panels/formParts";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { Icon } from "../common/icons";
import { CHANGE_LABEL } from "../colourOverlays";
import { useColours } from "../hooks/useTheme";
import { recentLabel, type RecentVersion } from "../preferences";
import { needsText } from "../common/permissionText";
import type { AppState, DraftInfo } from "../types";
import { PARTS_HIDDEN } from "../../../src/shared/hidingWords";
import { markText, markTitle } from "./agentChangesText";

const OTHER_REF = "__other";

/** Muted "main +N": the main model changed N objects since the draft started. */
export function BehindBadge({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span
      className="behind-badge muted small"
      title={`The main model changed ${n} object${n === 1 ? "" : "s"} since this draft started. Apply merges them; conflicts are shown first.`}
      data-testid="draft-behind"
    >
      main +{n}
    </span>
  );
}

/** Why a draft is read-only for the signed-in user, when it belongs to someone else (null when it can be changed, or when nobody can change anything). */
export function notYoursHint(d: DraftInfo | undefined, canStartDraft: boolean): string | null {
  if (!d || d.canEdit !== false || !canStartDraft) return null;
  return `${d.author ? `${d.author}'s draft` : "This draft has no recorded author"}: read-only for you. Start your own draft, or ask someone who may change it.`;
}

/** One draft in the sidebar: title, author and date, and a "⋯" menu (also on right-click). */
function DraftRow({
  d,
  active,
  canEditDraft,
  hint,
  others,
  onCompare,
  onOpen,
  onRename,
  onEditDescription,
  onDiscard,
  onUpdate,
}: {
  d: DraftInfo;
  active: boolean;
  canEditDraft: boolean;
  hint: string | null;
  /** The other drafts, which this one can be compared with. */
  others: DraftInfo[];
  onCompare(other: string): void;
  onOpen(): void;
  onRename(): void;
  onEditDescription(): void;
  onDiscard(): void;
  /** Update the draft from main; absent where nothing can be changed. */
  onUpdate?(): void;
}) {
  const [open, setOpen] = useState(false);
  const [comparing, setComparing] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    else setComparing(false);
  }, [open]);
  // The button of the menu has the focus before its row goes: a dialog gives it back there.
  const pick = (fn: () => void) => () => {
    toggle.current?.focus();
    setOpen(false);
    fn();
  };
  // Rename and Edit description are draft edits (`draft.edit`); Discard is for the author (`draft.discard`) or `draft.discard.any`.
  const canDiscard = !d.partial && (d.canDiscard ?? canEditDraft);
  const hasMenu = canEditDraft || canDiscard || others.length > 0;
  const by = [d.author, d.created].filter(Boolean).join(" · ");
  return (
    <li className="draft-row" title={hint ?? undefined} onContextMenu={!hasMenu ? undefined : (e) => (e.preventDefault(), setOpen(true))}>
      <button className={`link draft-title ${active ? "active" : ""}`} onClick={onOpen} data-testid={`draft-${d.id}`} title={draftTip(d)}>
        {d.title}
      </button>
      {hasMenu && (
        // Safari gives a pressed button no focus: a press in the menu would take the focus out of it, and the menu would be gone before the click.
        <span
          className="draft-menu-wrap"
          ref={wrap}
          onMouseDown={(e) => e.preventDefault()}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.stopPropagation();
              setOpen(false);
              toggle.current?.focus();
            }
          }}
        >
          <button
            ref={toggle}
            className="ghost icon"
            onClick={() => {
              toggle.current?.focus();
              setOpen(!open);
            }}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`Actions for ${d.title}`}
            title="Compare, rename, edit the description, discard"
            data-testid={`draft-menu-${d.id}`}
          >
            ⋯
          </button>
          {open && (
            <div className="pop-menu right" role="menu" data-testid={`draft-menu-popup-${d.id}`}>
              {others.length > 0 && (
                <>
                  <button role="menuitem" aria-expanded={comparing} onClick={() => setComparing(!comparing)} data-testid="draft-compare-with">
                    Compare with…
                  </button>
                  {comparing && (
                    <div className="draft-compare-list" role="group" aria-label={`Compare ${d.title} with`}>
                      {others.map((o) => (
                        <button key={o.id} role="menuitem" onClick={pick(() => onCompare(o.id))} data-testid={`draft-compare-${o.id}`}>
                          {o.title}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {canEditDraft && onUpdate && (
                // Disabled by `aria-disabled`, so that the keyboard reaches it and its reason.
                <button role="menuitem" className="menu-with-note" aria-disabled={d.behind <= 0 || undefined} onClick={d.behind > 0 ? pick(onUpdate) : undefined} data-testid="draft-update">
                  Update from main…
                  {d.behind <= 0 && <span className="muted small">No object changed in main</span>}
                </button>
              )}
              {canEditDraft && (
                <>
                  <button role="menuitem" onClick={pick(onRename)} data-testid="draft-rename">
                    Rename…
                  </button>
                  <button role="menuitem" onClick={pick(onEditDescription)} data-testid="draft-edit-description">
                    Edit description…
                  </button>
                </>
              )}
              {canDiscard && (
                <button role="menuitem" className="danger-text" onClick={pick(onDiscard)} data-testid="draft-discard">
                  Discard…
                </button>
              )}
            </div>
          )}
        </span>
      )}
      <div className="draft-sub muted small">
        {by}
        {hint && (
          <span title={hint} data-testid={`draft-readonly-${d.id}`}>
            {by && " · "}read-only for you
          </span>
        )}
        {(by || hint) && d.behind > 0 && " "}
        <BehindBadge n={d.behind} />
      </div>
      {d.agent && (
        <div className="draft-sub muted small" title={markTitle(d.agent)} data-testid={`draft-agent-${d.id}`}>
          {markText(d.agent)}
        </div>
      )}
    </li>
  );
}

/** Sidebar section: the main model and each draft (a planned change); open one, or start a new
 *  draft. With git: compare with, or open (read-only), a branch, tag or commit. */
export function DraftList({
  state,
  onSwitch,
  onNewDraft,
  onCompareRef,
  onCompare,
  onRename,
  onEditDescription,
  onDiscard,
  onUpdate,
  recent = [],
  shown,
  onOpenVersion,
}: {
  state: AppState;
  /** Versions opened before in this browser, newest first (DRF-04), and the version on screen now. */
  recent?: RecentVersion[];
  shown?: { model: string; compare: string | null };
  /** Open a recent version with its comparison. */
  onOpenVersion?(model: string, compare?: string): void;
  onSwitch(ref: string): void;
  onNewDraft(): void;
  onCompareRef(ref: string): void;
  /** Show the draft `id`, compared with the draft `other`. */
  onCompare(id: string, other: string): void;
  onRename(d: DraftInfo): void;
  onEditDescription(d: DraftInfo): void;
  onDiscard(d: DraftInfo): void;
  onUpdate?(d: DraftInfo): void;
}) {
  const [gitRef, setGitRef] = useState(state.git?.branch ?? "HEAD");
  const pickRef = async (): Promise<string | null> => {
    if (gitRef !== OTHER_REF) return gitRef;
    return promptDialog({ title: "Branch, tag or commit", placeholder: "e.g. main, v1.0, HEAD~3, a1b2c3d", confirmLabel: "Use" });
  };
  const draftIds = (r: RecentVersion) =>
    [r.m, r.c]
      .filter((v) => v?.startsWith("draft:"))
      .map((v) => v!.slice("draft:".length))
      .join(", ");
  const draftName = (id: string) => state.drafts.find((d) => d.id === id)?.title ?? null;
  const recentShown = onOpenVersion
    ? recent
        .filter((r) => !shown || r.m !== shown.model || (r.c ?? null) !== shown.compare)
        .map((r) => ({ r, label: recentLabel(r, draftName) }))
        .filter((x): x is { r: RecentVersion; label: string } => x.label !== null)
        .slice(0, 5)
        // Two drafts can have one title: then each says its ID too.
        .map((x, _, all) => (all.some((y) => y !== x && y.label === x.label) ? { ...x, label: `${x.label} (${draftIds(x.r)})` } : x))
    : [];
  // Refs typed under "Other…" before: offered again in the list.
  const recentRefs = gitRefs(state, recent).filter((r) => !state.git?.refs.includes(r));
  return (
    <section data-testid="draft-list">
      <h3 title="A draft is a planned change: a copy of the model you edit, compare and then apply or discard">Drafts</h3>
      {recentShown.length > 0 && (
        <div data-testid="recent-versions">
          <div className="muted small">Recent</div>
          <ul className="tree">
            {recentShown.map(({ r, label }, n) => (
              <li key={`${r.m}|${r.c ?? ""}`}>
                <button className="link" onClick={() => onOpenVersion?.(r.m, r.c)} data-testid={`recent-version-${n}`}>
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul className="tree">
        <li>
          <button
            className={`link ${state.model.ref === "main" ? "active" : ""}`}
            onClick={() => state.model.ref !== "main" && onSwitch("main")}
            data-testid="draft-main"
            title="The model in architecture/"
          >
            Main model
          </button>
        </li>
        {state.drafts.map((d) => (
          <DraftRow
            key={d.id}
            d={d}
            active={state.model.ref === `draft:${d.id}`}
            // A draft that touches a part this person cannot see is not theirs to update, rename or discard (the server refuses it).
            canEditDraft={!d.partial && (d.canEdit ?? state.can.createDraft)}
            hint={notYoursHint(d, state.can.createDraft)}
            others={state.drafts.filter((o) => o.id !== d.id)}
            onCompare={(other) => onCompare(d.id, other)}
            onOpen={() => state.model.ref !== `draft:${d.id}` && onSwitch(`draft:${d.id}`)}
            onRename={() => onRename(d)}
            onEditDescription={() => onEditDescription(d)}
            onDiscard={() => onDiscard(d)}
            onUpdate={onUpdate && (() => onUpdate(d))}
          />
        ))}
      </ul>
      {state.can.createDraft && (
        <button className="add" onClick={onNewDraft} data-testid="new-draft">
          + New draft
        </button>
      )}
      {state.git && (
        <div className="git-row" title="Compare with the model in a git branch, tag or commit, or open that version read-only">
          <span className="muted small">Git</span>
          <select value={gitRef} onChange={(e) => setGitRef(e.target.value)} data-testid="git-ref" aria-label="Git branch, tag or commit">
            {state.git.refs.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            {recentRefs.length > 0 && (
              <optgroup label="Recent">
                {recentRefs.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </optgroup>
            )}
            <option value={OTHER_REF}>Other…</option>
          </select>
          <button
            className="small"
            onClick={async () => {
              const r = await pickRef();
              if (r) onCompareRef(r);
            }}
            data-testid="git-compare"
          >
            Compare
          </button>
          <button
            className="small ghost"
            onClick={async () => {
              const r = await pickRef();
              if (r) onSwitch(`ref:${r}`);
            }}
            data-testid="git-open"
          >
            Open
          </button>
        </div>
      )}
    </section>
  );
}

/** A strip above the canvas whenever something other than the plain main model is shown: a
 *  draft (with Apply / Discard), a git version (read-only), or a comparison. */
export function VersionStrip({
  state,
  isDraft,
  showChanges,
  setShowChanges,
  onApply,
  onPlan,
  onDiscard,
  onStopCompare,
  onCompareWith,
  onExit,
  onUpdate,
  onAgent,
  agentOpen = false,
  pageOpen,
}: {
  state: AppState;
  isDraft: boolean;
  /** A page lies over the diagram: the one filled button is the page's own then. */
  pageOpen: boolean;
  showChanges: boolean;
  setShowChanges(v: boolean): void;
  /** For a draft: what the changes are measured against, where it started ("base") or the main model as it is now ("main"). */
  onCompareWith(against: "base" | "main"): void;
  onApply(): void;
  onPlan(): void;
  onDiscard(): void;
  onStopCompare(): void;
  onExit(): void;
  /** Update the draft shown from main; absent when the person may not. */
  onUpdate?(): void;
  /** Open or close what an agent changed in the draft shown; absent where it cannot be read. */
  onAgent?(): void;
  agentOpen?: boolean;
}) {
  const s = state.compare?.summary;
  // A draft is compared with its start or with main now (a toggle below); anything else (a git version) shows "compared with" and "Stop comparing".
  const draftToggle = isDraft && (state.compare?.against === "base" || state.compare?.against === "main");
  const comparingOther = state.compare && !draftToggle;
  const draft = isDraft ? state.drafts.find((d) => `draft:${d.id}` === state.model.ref) : undefined;
  const hint = notYoursHint(draft, state.can.createDraft);
  /** The draft touches a part this person cannot see: it can be read and compared, and not updated, applied or discarded. */
  const inPart = !!draft?.partial;
  const note = state.can.applyDraft && !inPart ? applyNote(state) : null;
  return (
    <div className="draft-strip" data-testid={isDraft ? "draft-banner" : "version-strip"}>
      <Icon name="layers" size={14} />
      <strong className="strip-title" title={state.model.title} data-testid="strip-title">
        {state.model.title}
      </strong>
      <div className="strip-actions">
        {isDraft && (
          <button className="small" onClick={onPlan} title="What to build, and how much of it the code already does" data-testid="draft-plan">
            Coding plan…
          </button>
        )}
        {note && (
          <span className="muted small strip-note" data-testid="draft-apply-which">
            {note}
          </span>
        )}
        {inPart && (state.can.applyDraft || state.can.discardDraft) && (
          <span className="muted small strip-note" data-testid="draft-in-part">
            {PARTS_HIDDEN}
          </span>
        )}
        {isDraft && !inPart && state.can.applyDraft && (
          <button className={pageOpen ? "small" : "primary small"} onClick={onApply} data-testid="draft-apply">
            Apply…
          </button>
        )}
        {isDraft && !state.can.applyDraft && state.can.createDraft && (
          <span className="muted small" data-testid="draft-apply-note">
            Your role cannot apply a draft.{needsText(state, "draft.apply")}
          </span>
        )}
        {isDraft && !inPart && state.can.discardDraft && (
          <button className="small" onClick={onDiscard} data-testid="draft-discard">
            Discard
          </button>
        )}
        {comparingOther && (
          <button className="ghost small" onClick={onStopCompare} data-testid="stop-compare">
            Stop comparing
          </button>
        )}
        {state.model.ref !== "main" && (
          <button className="ghost small" onClick={onExit} data-testid="draft-exit">
            Back to main
          </button>
        )}
      </div>
      <div className="strip-meta">
        {state.model.ref.startsWith("ref:") && <span className="muted small">read-only</span>}
        {comparingOther && (
          <span className="small truncate" data-testid="compare-title" title={`compared with ${state.compare!.title}`}>
            compared with <strong>{state.compare!.title}</strong>
          </span>
        )}
        {isDraft && !comparingOther && (
          <label className="check small" title="Colour what this draft adds, changes and removes">
            <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} data-testid="show-changes" />
            Show changes
          </label>
        )}
        {draftToggle && (
          <span className="seg" role="group" aria-label="Compare this draft with" data-testid="compare-toggle">
            {(
              [
                ["base", "Since it started", "Compare with the main model as it was when this draft was made: only what this draft changed"],
                ["main", "Against main now", "Compare with the main model as it is now: also shows what main changed since the draft started"],
              ] as const
            ).map(([k, label, tip]) => (
              <button
                key={k}
                type="button"
                className={`small ${state.compare!.against === k ? "active" : ""}`}
                aria-pressed={state.compare!.against === k}
                title={tip}
                onClick={() => state.compare!.against !== k && onCompareWith(k)}
                data-testid={`compare-${k}`}
              >
                {label}
              </button>
            ))}
          </span>
        )}
        {draftToggle && state.compare!.against === "main" && (
          <span className="muted small truncate" title={`compared with ${state.compare!.title}`} data-testid="compare-title">
            compared with <strong>{state.compare!.title}</strong>
          </span>
        )}
        {hint && (
          <span className="muted small strip-note" data-testid="draft-readonly-note">
            {hint}
          </span>
        )}
        {s && <SummaryChips s={s} compact />}
        {isDraft && <BehindBadge n={draft?.behind ?? 0} />}
        {isDraft && !inPart && onUpdate && (draft?.behind ?? 0) > 0 && (
          <button className="small" onClick={onUpdate} title="Bring main's changes into this draft" data-testid="strip-update">
            Update from main…
          </button>
        )}
        {draft?.agent && (
          <div className="strip-agent">
            <span className="small" title={markTitle(draft.agent)} data-testid="strip-agent">
              {markText(draft.agent)}
            </span>
            {onAgent && (
              <button className="small" onClick={onAgent} aria-expanded={agentOpen} title="Go through the agent's changes, take some out, or put the draft back" data-testid="strip-agent-open">
                What the agent changed
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const SIGN: Record<string, string> = { added: "+", changed: "~", removed: "−" };

/** Counts of added / changed / removed objects; `compact` (the banner) shows "+1 ~0 −5". */
export function SummaryChips({ s, compact = false }: { s: { added: number; changed: number; removed: number; layout: number; code?: number }; compact?: boolean }) {
  const colours = useColours();
  return (
    <span className="change-summary small" data-testid="change-summary">
      {(["added", "changed", "removed"] as const).map((k) => (
        <span key={k} className="change-count" title={`${s[k]} ${CHANGE_LABEL[k].toLowerCase()}`} data-count={k}>
          <span className="dot" style={{ background: colours.change[k] }} />
          {compact ? `${SIGN[k]}${s[k]}` : `${s[k]} ${CHANGE_LABEL[k].toLowerCase()}`}
        </span>
      ))}
      {(s.code ?? 0) > 0 && (
        <span className="muted" title="Code files added, changed or removed behind mapped objects" data-count="code">
          {compact ? `· ${s.code} code` : `${s.code} code file${s.code === 1 ? "" : "s"}`}
        </span>
      )}
      {s.layout > 0 && (
        <span className="muted" title="Moved or resized boxes, line shapes, styles">
          {compact ? `· ${s.layout} layout` : `and ${plural(s.layout, "layout change")}`}
        </span>
      )}
    </span>
  );
}

/**
 * The form for a draft's name and description: "New draft" (both fields), or just one of them from the
 * row menu. `onSubmit` may throw: its message (a duplicate title, say) is shown in the dialog; false keeps the dialog open
 * with nothing done (the person kept unsaved work that the new draft would leave).
 */
export function DraftDialog({
  mode,
  draft,
  onSubmit,
  onClose,
}: {
  mode: "new" | "rename" | "description";
  draft?: DraftInfo;
  onSubmit(values: { title: string; description: string }): Promise<boolean | void>;
  onClose(): void;
}) {
  const [title, setTitle] = useState(draft?.title ?? "");
  const [description, setDescription] = useState(draft?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canSubmit = title.trim() !== "" && !busy;
  // A new draft being created is not unsaved: the move that follows (the new draft opens) does not ask about this
  // dialog. A rename or description stays unsaved until its save answers.
  const confirmLeave = useUnsavedGuard(useChanged([title, description]) && !(busy && mode === "new"), { scope: "dialog", onDiscard: onClose });
  /** The dialog's own close: not while a save is on its way (it closes when the save answers). */
  const closeAsk = () => (busy ? Promise.resolve(false) : confirmLeave());
  const submit = async () => {
    if (!canSubmit) return;
    flushSync(() => setBusy(true));
    setError(null);
    try {
      if ((await onSubmit({ title: title.trim(), description: description.trim() })) === false) return setBusy(false);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const heading = mode === "new" ? "New draft" : mode === "rename" ? "Rename draft" : "Edit description";
  return (
    <Modal title={heading} onClose={onClose} guard={closeAsk} testId={mode === "new" ? "new-draft-dialog" : "edit-draft-dialog"}>
      <form
        className="draft-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {mode === "new" && <p className="muted small">A draft is a planned change: a copy of the model you edit, then apply or discard.</p>}
        {mode !== "description" && (
          <label className="field">
            <span>Title</span>
            <input
              type="text"
              autoFocus
              value={title}
              maxLength={120}
              placeholder="e.g. Add audit log"
              onChange={(e) => setTitle(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              aria-invalid={error ? true : undefined}
              data-testid="draft-title"
            />
          </label>
        )}
        {mode !== "rename" && (
          <label className="field">
            <span>Description (optional)</span>
            <textarea
              rows={4}
              value={description}
              autoFocus={mode === "description"}
              placeholder="What this change is for, and why"
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && (e.preventDefault(), void submit())}
              data-testid="draft-description"
            />
          </label>
        )}
        {error && (
          <div className="dialog-error" role="alert" data-testid="draft-error">
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" onClick={async () => (await closeAsk()) && onClose()} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!canSubmit} aria-busy={busy} data-testid={mode === "new" ? "draft-create" : "draft-save"}>
            {mode === "new" ? "Create" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
