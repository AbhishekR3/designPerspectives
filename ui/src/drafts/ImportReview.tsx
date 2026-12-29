/**
 * Review of an import draft (COD-02): how many items are verified, what is accepted, and the items with low
 * confidence worked one at a time. The levels are computed by the tool from the files (never from what BMO
 * says about itself). Shown in the changes panel while an import draft is open; read-only when the draft is not yours.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { Icon } from "../common/icons";
import { errorMessage, notify } from "../common/notify";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { ImportReviewResponse, ReviewCheck, ReviewItem, ReviewRule, ReviewState } from "../types";
import { acceptedText, acceptedUnchecked, answeredText, goneItems, goneText, NOTE_KEPT } from "./importReviewText";
import { EmptyNote } from "../common/Empty";

const LEVEL_LABEL: Record<ReviewItem["level"], string> = { verified: "Verified", partly: "Partly verified", unverified: "Unverified" };

const RULE_LABEL: Record<ReviewRule, string> = {
  "scan-fact": "Found by the scan",
  "user-note": "Stated by a person",
  "manifest-path": "A manifest sits at its code path",
  "manifest-service": "The scan found this service in a manifest",
  "file-exists": "The cited file exists",
  "lines-exist": "The cited lines exist",
  "text-found": "The name or quoted text is in the file",
  "import-edge": "The code imports across this connection",
  "flow-step": "Each step of the flow",
  "no-evidence": "No evidence was given",
};
const KIND_LABEL = { object: "Object", relationship: "Connection", flow: "Flow", decision: "Decision" } as const;

/** Items a person can still act on: those that are not rejected. */
const counts = (review: ReviewState) => {
  const items = Object.values(review.items);
  const by = (f: (i: ReviewItem) => boolean) => items.filter(f).length;
  return {
    total: items.length,
    verified: by((i) => i.level === "verified"),
    partly: by((i) => i.level === "partly"),
    unverified: by((i) => i.level === "unverified"),
    accepted: by((i) => i.decision === "accepted"),
    pending: by((i) => i.decision === "pending"),
    rejected: by((i) => i.decision === "rejected"),
  };
};

/** What a reviewer can do about an item that is not verified, from the checks that failed (COD-03: the tool, not the file, decides). */
function nextStep(item: ReviewItem): string | null {
  if (item.level === "verified") return null;
  const failed = new Set(item.checks.filter((c) => !c.ok).map((c) => c.rule));
  if (failed.has("user-note"))
    return "A person's note counts only when its exact words are in what someone typed: the intake answers, feedback saved for this draft, or the description. Accept it yourself if you know it is right.";
  if (failed.has("no-evidence")) return "Nothing in the code or in what a person typed backs this. Accept it if you know it is right; otherwise reject it, or tell BMO what is wrong.";
  return "The checks above did not verify it. Accept it if you know it is right; otherwise reject it, or tell BMO what is wrong.";
}

/** A relationship whose label the import replaced (suggest-labels): the old label beside the new one. Rejecting the item keeps the old one. */
function WasLabel({ item }: { item: ReviewItem }) {
  if (item.oldDescription === undefined) return null;
  return (
    <div className="muted small review-was" data-testid="review-was">
      Was: {item.oldDescription ? <q>{item.oldDescription}</q> : "no label"}
    </div>
  );
}

/** What an accepted item rests on when dp could not check it, and who gave the answer it comes from. */
function AcceptedLine({ item, me }: { item: ReviewItem; me: string | null }) {
  const lines = [acceptedUnchecked(item) ? acceptedText(item.by, me) : null, answeredText(item)].filter((x) => x !== null);
  return lines.length === 0 ? null : (
    <div className="muted small review-accepted" data-testid="review-accepted">
      {lines.join(". ")}
    </div>
  );
}

function CheckLine({ c }: { c: ReviewCheck }) {
  return (
    <li className={c.ok ? "ok" : "bad"} data-testid={`review-check-${c.rule}`}>
      <Icon name={c.ok ? "check" : "warning"} size={12} /> <span>{RULE_LABEL[c.rule] ?? c.rule}</span>
      {c.path && (
        <span className="muted small">
          {" "}
          <code>
            {c.path}
            {c.line ? `:${c.line}` : ""}
          </code>
        </span>
      )}
      {c.note && <span className="muted small"> {c.note}</span>}
    </li>
  );
}

/** The items of the review that are not in the draft any more (`goneItems`). When that cannot be read: the rejected ones. */
async function goneOf(draftId: string, items: ReviewState["items"]): Promise<ReadonlySet<string>> {
  try {
    const [changes, decisions] = await Promise.all([api.draftChanges(draftId), Object.values(items).some((i) => i.kind === "decision") ? api.decisions() : []]);
    return goneItems(items, changes, decisions);
  } catch {
    return new Set(Object.keys(items).filter((k) => items[k]!.decision === "rejected"));
  }
}

interface Props {
  draftId: string;
  /** May the signed-in person change this draft (its reviewer)? Without it the block is read-only. */
  canEdit: boolean;
  /** The signed-in person's name, or null without sign-in. */
  me: string | null;
  /** The model's version: the review is read again when it changes. */
  version: number | string;
  /** The draft was just opened from a page that is gone now: the review takes the focus once it is there, and says so (`onFocused`). */
  takeFocus?: boolean;
  onFocused?(): void;
  /** Show an item on the diagram (`object:<id>` and `relationship:<id>` keys). */
  onPick(key: string, item: ReviewItem): void;
  /** Reload the model after a decision (a reject changes the draft). */
  onChanged(): Promise<void>;
}

export function ImportReview({ draftId, canEdit, me, version, takeFocus = false, onFocused, onPick, onChanged }: Props) {
  const [data, setData] = useState<ImportReviewResponse | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [none, setNone] = useState(false);
  /** The draft was made by an import, but its review file is missing or unreadable (the server refuses to apply it until it is made again). */
  const [lost, setLost] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [index, setIndex] = useState(0);
  const [skipped, setSkipped] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

  /** The newest load: an older answer that comes later is dropped. */
  const newest = useRef(0);
  const load = useCallback(async () => {
    const my = ++newest.current;
    try {
      const r = await api.importReview();
      // Read again with every change of the draft (`version`), so an undo that brings an item back offers Accept again.
      const without = await goneOf(draftId, r.review.items);
      if (my !== newest.current) return;
      setData(r);
      setGone(without);
      setNone(false);
      setLost(null);
      setError(null);
    } catch (e) {
      if (my !== newest.current) return;
      if (e instanceof ApiError && e.status === 404) setNone(true);
      else if (e instanceof ApiError && e.status === 422 && /review of this draft is missing/i.test(e.message)) setLost(e.message);
      else setError(errorMessage(e));
    }
  }, [draftId]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const head = useRef<HTMLHeadingElement>(null);
  const there = data !== null || lost !== null || none || error !== null;
  useEffect(() => {
    if (!takeFocus || !there) return;
    head.current?.focus();
    onFocused?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it is there: the callback is a new function on every render
  }, [takeFocus, there]);
  const title = (
    <h3 className="panel-subtitle" tabIndex={-1} ref={head} data-testid="review-title">
      Review import
    </h3>
  );

  if (none) return null;
  if (lost && !data) {
    return (
      <section className="import-review" data-testid="import-review-lost" aria-label="Review import">
        {title}
        <p className="small" role="alert">
          {lost}
        </p>
        {canEdit && (
          <button
            className="small primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              api
                .reviewVerifyAll()
                .then(() => load())
                .then(() => onChanged())
                .catch((e) => notify.error(errorMessage(e)))
                .finally(() => setBusy(false));
            }}
            data-testid="review-rebuild"
          >
            Check again and rebuild the review
          </button>
        )}
      </section>
    );
  }
  if (!data) return error ? <p className="error-text small">Could not load the review: {error}</p> : null;
  const { review } = data;
  const c = counts(review);
  const low = data.lowConfidenceKeys;
  const unchecked = Object.entries(review.items).filter(([, it]) => acceptedUnchecked(it));
  const at = Math.min(index, Math.max(0, low.length - 1));
  const key = low[at];
  const item = key ? review.items[key] : undefined;

  /** Run one change, show its answer, reload the model. */
  const act = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      await load();
      await onChanged();
      return r;
    } catch (e) {
      notify.error(errorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const decide = async (k: string, action: "accept" | "reject" | "verify" | "pending") => {
    const r = await act(() => api.reviewItem(k, { action }));
    if (r && action === "reject" && r.alsoRejected.length) notify.info(`Also rejected, because they depend on it: ${r.alsoRejected.map((x) => review.items[x]?.name ?? x).join(", ")}.`);
  };
  const acceptAll = async () => {
    const r = await act(() => api.reviewAcceptAll());
    if (r) setSkipped(r.skipped.length);
  };

  return (
    <section className="import-review" data-testid="import-review" aria-label="Review import">
      {title}
      <p className="small" data-testid="review-counts">
        <span data-testid="review-count-verified">{c.verified} verified</span> · <span data-testid="review-count-partly">{c.partly} partly verified</span> ·{" "}
        <span data-testid="review-count-unverified">{c.unverified} unverified</span>
      </p>
      <p className="small muted" data-testid="review-decisions">
        <span data-testid="review-count-accepted">{c.accepted} accepted</span> · <span data-testid="review-count-pending">{c.pending} pending</span>
        {c.rejected > 0 && <span data-testid="review-count-rejected"> · {c.rejected} rejected</span>}
      </p>
      {!canEdit && (
        <p className="muted small" data-testid="review-readonly">
          This draft is not yours: you can read the review, but only its author or someone who may change any draft can change it.
        </p>
      )}
      {canEdit && (
        <div className="row wrap">
          <button
            className="small"
            onClick={() => void acceptAll()}
            disabled={busy || c.pending === 0}
            title="Accepts the pending items that are verified or partly verified. Unverified items need one decision each."
            data-testid="review-accept-all"
          >
            Accept all verified
          </button>
        </div>
      )}
      {skipped !== null && (skipped === 0 || low.length > 0) && (
        <p className="small" role="status" data-testid="review-skipped">
          {skipped === 0
            ? "No unverified items were left out."
            : `${low.length} unverified item${low.length === 1 ? " was" : "s were"} not accepted. ${low.length === 1 ? "It needs" : "They need"} one decision${low.length === 1 ? "" : " each"}, below.`}
        </p>
      )}

      <h4>
        Low confidence{" "}
        <span className="muted" data-testid="review-low-count">
          ({low.length})
        </span>
      </h4>
      {low.length === 0 && <EmptyNote testId="review-low-empty">No unverified item is waiting for a decision.</EmptyNote>}
      {key && item && (
        <div className="review-item" data-testid="review-item" data-key={key}>
          <div className="row between">
            <button className="link review-item-name" onClick={() => onPick(key, item)} title="Show on the diagram" data-testid="review-item-pick">
              {item.name}
            </button>
            <span className="muted small">
              {at + 1} of {low.length}
            </span>
          </div>
          <div className="muted small">
            {KIND_LABEL[item.kind]} · <span className={`review-level ${item.level}`}>{LEVEL_LABEL[item.level]}</span>
          </div>
          <WasLabel item={item} />
          <ul className="review-checks" data-testid="review-checks">
            {item.checks.map((ck, i) => (
              <CheckLine key={i} c={ck} />
            ))}
          </ul>
          {canEdit && (gone.has(key) || nextStep(item)) && (
            <p className="muted small review-next-step" data-testid="review-next-step">
              {gone.has(key) ? goneText(canEdit) : nextStep(item)}
            </p>
          )}
          {canEdit && (
            <>
              <div className="row wrap">
                <button className="small" onClick={() => void decide(key, "verify")} disabled={busy} data-testid="review-verify">
                  Verify again
                </button>
                {!gone.has(key) && (
                  <button className="small primary" onClick={() => void decide(key, "accept")} disabled={busy} data-testid="review-accept">
                    Accept
                  </button>
                )}
                <button className="small danger" onClick={() => void decide(key, "reject")} disabled={busy} data-testid="review-reject">
                  Reject
                </button>
              </div>
              <FeedbackBox
                key={key}
                keep={`${draftId}|item|${key}`}
                label="Tell BMO"
                placeholder="What should BMO know about this item?"
                initial={item.feedback ?? ""}
                testId="review-item-feedback"
                onSave={(text) => act(() => api.reviewItem(key, { action: "feedback", text })).then((r) => r !== undefined)}
              />
            </>
          )}
          {low.length > 1 && (
            <div className="row">
              <button className="ghost small" onClick={() => setIndex((at + low.length - 1) % low.length)} data-testid="review-prev">
                Previous
              </button>
              <button className="ghost small" onClick={() => setIndex((at + 1) % low.length)} data-testid="review-next">
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {unchecked.length > 0 && (
        <details className="import-details" data-testid="review-unchecked">
          <summary>Accepted, but dp could not check ({unchecked.length})</summary>
          <ul className="review-all">
            {unchecked.map(([k, it]) => (
              <li key={k}>
                <button className="link" onClick={() => onPick(k, it)} title="Show on the diagram">
                  {it.name}
                </button>
                <AcceptedLine item={it} me={me} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {canEdit && (
        <FeedbackBox
          keep={`${draftId}|draft`}
          label="Tell BMO about the whole draft"
          placeholder="Anything BMO should change in the next version of this import."
          initial={review.draftFeedback ?? ""}
          testId="review-draft-feedback"
          onSave={(text) => act(() => api.reviewDraftFeedback(text)).then((r) => r !== undefined)}
        />
      )}

      <button className="ghost small" onClick={() => setShowAll(!showAll)} aria-expanded={showAll} data-testid="review-all-toggle">
        {showAll ? "Hide all items" : `All items (${c.total})`}
      </button>
      {showAll && (
        <ul className="review-all" data-testid="review-all">
          {Object.entries(review.items).map(([k, it]) => (
            <li key={k} data-testid={`review-row-${k}`} data-decision={it.decision}>
              <button className="link" onClick={() => onPick(k, it)} title="Show on the diagram">
                {it.name}
              </button>
              <span className="muted small">
                {KIND_LABEL[it.kind]} · {LEVEL_LABEL[it.level].toLowerCase()} · {it.decision}
                {it.by ? ` by ${it.by}` : ""}
              </span>
              <WasLabel item={it} />
              <AcceptedLine item={it} me={me} />
              {gone.has(k) && (
                <div className="muted small" data-testid={`review-row-gone-${k}`}>
                  {goneText(canEdit)}
                </div>
              )}
              {canEdit && (
                <span className="row">
                  {it.decision !== "accepted" && !gone.has(k) && (
                    <button className="tiny" onClick={() => void decide(k, "accept")} disabled={busy} data-testid={`review-row-accept-${k}`}>
                      Accept
                    </button>
                  )}
                  {it.decision !== "rejected" && (
                    <button className="tiny" onClick={() => void decide(k, "reject")} disabled={busy} data-testid={`review-row-reject-${k}`}>
                      Reject
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Unsaved notes to BMO, by draft and item: the review is drawn in the diagram's panel or above an object's details, so
 * it is mounted anew when the selection comes or goes (or another item is shown), and its typed text must survive that.
 */
const unsavedNotes = new Map<string, string>();

/** A text box with a Save button: feedback for BMO, kept as written. It belongs to the draft on screen (scope `version`). */
function FeedbackBox({
  keep,
  label,
  placeholder,
  initial,
  testId,
  onSave,
}: {
  keep: string;
  label: string;
  placeholder: string;
  initial: string;
  testId: string;
  onSave(text: string): Promise<boolean>;
}) {
  const kept = useId();
  const [text, setTextNow] = useState(() => unsavedNotes.get(keep) ?? initial);
  const [saved, setSaved] = useState(initial);
  const setText = (t: string, against = saved) => {
    if (t === against) unsavedNotes.delete(keep);
    else unsavedNotes.set(keep, t);
    setTextNow(t);
  };
  useUnsavedGuard(text !== saved, { scope: "version", message: "Your note to BMO is not saved.", onDiscard: () => setText(saved) });
  const seen = useRef(initial);
  useEffect(() => {
    if (seen.current === initial) return;
    seen.current = initial;
    setText(initial, initial);
    setSaved(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new stored note resets the box
  }, [initial]);
  return (
    <label className="field review-feedback">
      <span>{label}</span>
      <textarea rows={2} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} aria-label={label} aria-describedby={kept} data-testid={testId} />
      <span id={kept} className="muted small" data-testid={`${testId}-kept`}>
        {NOTE_KEPT}
      </span>
      <span className="row">
        <button
          className="small"
          disabled={text === saved}
          onClick={(e) => {
            e.preventDefault();
            void onSave(text).then((ok) => {
              if (!ok) return;
              setSaved(text);
              unsavedNotes.delete(keep);
            });
          }}
          data-testid={`${testId}-save`}
        >
          Save
        </button>
        {text === saved && saved && <span className="muted small">Saved</span>}
      </span>
    </label>
  );
}
