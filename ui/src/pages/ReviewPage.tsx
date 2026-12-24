/**
 * Design reviews (REC-05, Wave 31): a page over the diagram where a person reviews a design by hand, without an LLM. The address
 * says what is shown (common/reviewText.ts): the reviews, the form that starts one (ReviewStart.tsx), or one review with its rows
 * (ReviewRow.tsx). A review is a set of rows on the checklist; each is answered with one of four words, and what dp itself finds
 * stands beside the answer. A draft's review is worked on in that draft; anywhere else its answers can be read. Not in a static export.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { timeAgo, type CommentsApi } from "../common/comments";
import { confirmDialog } from "../common/dialogs";
import { Icon } from "../common/icons";
import { plural } from "../common/plural";
import { groupRows, newReviewPage, progressPercent, progressText, reviewLock, reviewName, reviewPage, rowsLeft, rowState, verdictsText, whereText, type ReviewAt } from "../common/reviewText";
import type { ChecklistApi } from "../hooks/useChecklist";
import type { FindingsApi } from "../hooks/useFindings";
import { useFindingTargets } from "../hooks/useFindingTargets";
import { useReview, type ReviewApi } from "../hooks/useReview";
import { dialogOpen } from "../panels/formParts";
import type { AppState, DesignReviewResponse, DesignReviewRow, DesignReviewSummary } from "../types";
import { ReviewRow, type RowCtx } from "./ReviewRow";
import { ReviewStart } from "./ReviewStart";

interface Props {
  state: AppState;
  at: ReviewAt;
  checklist: ChecklistApi;
  comments: CommentsApi;
  findings: FindingsApi;
  /** This person may acknowledge findings in the version shown. */
  canAcknowledge: boolean;
  /** This person may change the rules of the version shown. */
  canRules: boolean;
  /** Another address of the page. `replace`: the page goes there by itself, and nothing is asked. */
  onGo(page: string, o?: { replace?: boolean }): void;
  onClose(): void;
  /** Show another version of the model, with this page over it. */
  onOpenVersion(model: string): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  onOpenRule(rule: string): void;
  onOpenNote(slug: string): void;
  onOpenReference(): void;
  onOpenThread(id: string): void;
  onOpenChecklist(): void;
}

export function ReviewPage(p: Props) {
  const { state, at, checklist, onGo, onClose } = p;
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState("");
  const id = at.view === "one" ? at.id : null;
  const review = useReview(state, checklist, id, () => void p.comments.reload());
  const lock = reviewLock({ ref: state.model.ref, readOnlyServer: state.readOnlyServer, can: checklist.can });
  const reviews = checklist.data?.reviews ?? null;
  const summary = review.data?.review ?? reviews?.find((r) => r.id === id) ?? null;

  // Escape closes the page, as on the Findings page: only for the page's own focus, and not while something is being typed that
  // takes the key itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!(t === document.body || !!root.current?.contains(t)) || t?.closest(".finding-form, .dreview-form, [data-typing]")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // From one address of the page to another, what had the focus is gone. When the page opens, the app sees to it.
  const place = at.view === "one" ? at.id : at.view;
  const shown = useRef(place);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    setSaid("");
    root.current?.querySelector(".notes-body-wrap")?.scrollTo({ top: 0 });
    heading.current?.focus();
  }, [place]);

  const title = at.view === "list" ? "Design reviews" : at.view === "new" ? "Start a review" : summary ? `Review: ${summary.name}` : "Design review";
  return (
    <div ref={root} className="page" data-testid="review-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="review-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <span className="grow" />
        {at.view === "list" && !lock && (
          <button className="primary" onClick={() => onGo(newReviewPage())} data-testid="review-new">
            <Icon name="plus" size={14} /> Start a review
          </button>
        )}
        {at.view !== "list" && (
          <button onClick={() => onGo(reviewPage())} data-testid="review-back">
            All reviews
          </button>
        )}
      </header>
      <div className="notes-body-wrap dreview">
        <p className="visually-hidden" role="status" data-testid="review-said">
          {said}
        </p>
        {lock && (
          <p className="muted" data-testid="review-read-only">
            {lock}
          </p>
        )}
        {at.view === "list" && <Reviews reviews={reviews} onOpen={(r) => onGo(reviewPage(r))} />}
        {at.view === "new" && !lock && (
          <ReviewStart
            state={state}
            scope={at.scope}
            onScope={(scope) => onGo(newReviewPage(scope), { replace: true })}
            onStart={async (body) => {
              const made = await review.start(body);
              if (made) onGo(reviewPage(made), { replace: true });
            }}
            onOpenReference={p.onOpenReference}
          />
        )}
        {id !== null && review.gone && (
          <p role="alert" data-testid="review-gone">
            There is no review “{id}” here. It may have been deleted.
          </p>
        )}
        {id !== null && review.error && (
          <p className="error" role="alert">
            Could not load the review: {review.error}{" "}
            <button className="small" aria-busy={review.loading} onClick={() => void review.reload()} data-testid="review-retry">
              Retry
            </button>
          </p>
        )}
        {id !== null && !review.data && !review.gone && !review.error && <p className="muted">Loading…</p>}
        {review.data && <OneReview key={review.data.review.id} data={review.data} review={review} lock={lock} say={setSaid} page={p} />}
      </div>
    </div>
  );
}

/** Every review, the newest first. */
function Reviews({ reviews, onOpen }: { reviews: DesignReviewSummary[] | null; onOpen(id: string): void }) {
  if (!reviews) return <p className="muted">Loading…</p>;
  if (!reviews.length)
    return (
      <p className="muted" data-testid="review-none">
        No design was reviewed here yet. A review goes through a list of problems to look for, one row at a time, with what dp itself finds beside each. It needs no LLM.
      </p>
    );
  return (
    <ul className="dreview-list" role="list">
      {reviews.map((r) => {
        const verdicts = verdictsText(r.verdicts);
        return (
          <li key={r.id} data-testid={`review-item-${r.id}`}>
            <button className="link strong" onClick={() => onOpen(r.id)} data-testid={`review-open-${r.id}`}>
              {reviewName(r)}
            </button>
            <span>
              {progressText(r)}
              {verdicts && <span className="muted">: {verdicts}</span>}
            </span>
            <span className="muted small">
              Started by {r.author}, <span title={new Date(r.at).toLocaleString()}>{timeAgo(r.at)}</span>
              {r.missing ? ". What it is about is not in this version" : ""}
              {r.where === "gone" ? ". Its draft was applied or discarded" : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function OneReview({ data, review, lock, say, page: p }: { data: DesignReviewResponse; review: ReviewApi; lock: string | null; say(what: string): void; page: Props }) {
  const { state, comments, findings } = p;
  const { review: r, rows } = data;
  const where = whereText(r);
  const here = r.where === "here" && !review.stale;
  const can = here && !lock;
  const openNow = rows.filter((x) => rowState(x.item) === "open").map((x) => x.item.id);
  const [filter, setFilter] = useState<"open" | "all">(can && openNow.length ? "open" : "all");
  // An answered row stays in sight until the filter is chosen again: its note is written after the answer.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set(openNow));
  const listed = filter === "all" ? rows : rows.filter((x) => kept.has(x.item.id) || rowState(x.item) === "open");
  const allButton = useRef<HTMLButtonElement>(null);
  const targets = useFindingTargets(state, p.onReveal, p.onOpenDiagram);

  // A comment is changed on its diagram: its state is read from the comments, and one that was there and is not any more was deleted.
  const seen = useRef(new Set<string>());
  for (const t of comments.threads) seen.current.add(t.id);
  const threadOf = (row: DesignReviewRow): DesignReviewRow["thread"] => {
    if (!row.thread) return undefined;
    const { id } = row.thread;
    const live = comments.threads.find((t) => t.id === id);
    return live ? { id, status: live.status } : seen.current.has(id) ? { id, status: "deleted" } : row.thread;
  };

  const { reload } = review;
  // The row's finding is shown as acknowledged once the review says so: the list moves the focus then.
  const settled = useCallback(
    async (change: Promise<boolean>) => {
      const ok = await change;
      if (ok) await reload();
      return ok;
    },
    [reload],
  );
  const ctx: RowCtx = {
    review,
    scope: r.scope,
    scopeMissing: !!r.missing,
    can,
    dpHere: here,
    comments,
    canAcknowledge: p.canAcknowledge && here,
    acknowledge: (f, reason) => settled(findings.acknowledge(f, reason)),
    clear: (f) => settled(findings.clear(f)),
    all: findings.data ?? undefined,
    canRules: p.canRules,
    targets,
    threadOf,
    say,
    onOpenFile: p.onOpenFile,
    onOpenRule: p.onOpenRule,
    onOpenNote: p.onOpenNote,
    onOpenThread: p.onOpenThread,
    onOpenChecklist: p.onOpenChecklist,
  };

  const remove = async () => {
    const answers = r.answered ? ` with ${plural(r.answered, "answer")}` : "";
    const yes = await confirmDialog({
      title: "Delete this review?",
      message: `Its ${plural(r.total, "row")} ${r.total === 1 ? "goes" : "go"}${answers}, for everyone. The comments and follow-ups made from it stay. This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (yes && (await review.remove())) p.onGo(reviewPage(), { replace: true });
  };

  const left = rowsLeft(r);
  return (
    <>
      <div className="dreview-summary">
        <p>
          {r.draft && (
            <span data-testid="review-draft">
              Draft: <strong>{r.draft.title}</strong>.{" "}
            </span>
          )}
          <span className="muted">
            Started by {r.author}, <span title={new Date(r.at).toLocaleString()}>{timeAgo(r.at)}</span>.
          </span>
        </p>
        {r.missing && <p data-testid="review-missing">What this review is about, “{r.name}”, is not in the version shown.</p>}
        {where && (
          <div className="dreview-where" role="note" data-testid="review-where">
            <span>{where.text}</span>
            {where.open && (
              <button className="small" onClick={() => p.onOpenVersion(where.open!.model)} data-testid="review-open-version">
                {where.open.label}
              </button>
            )}
          </div>
        )}
        <p data-testid="review-progress-text">{progressText(r)}</p>
        <div
          className="cl-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={r.total}
          aria-valuenow={r.total - left}
          aria-valuetext={progressText(r)}
          aria-label="Rows answered"
          data-testid="review-progress"
        >
          <span style={{ width: `${progressPercent(r)}%` }} />
        </div>
        <div className="dreview-tools">
          <div className="row" role="group" aria-label="Show">
            <button
              className={`tiny${filter === "open" ? " on" : ""}`}
              aria-pressed={filter === "open"}
              onClick={() => {
                setKept(new Set(openNow));
                setFilter("open");
              }}
              data-testid="review-filter-open"
            >
              Open ({openNow.length})
            </button>
            <button ref={allButton} className={`tiny${filter === "all" ? " on" : ""}`} aria-pressed={filter === "all"} onClick={() => setFilter("all")} data-testid="review-filter-all">
              All ({rows.length})
            </button>
          </div>
          <span className="grow" />
          {!lock && (
            <button className="small danger" onClick={() => void remove()} data-testid="review-delete">
              Delete this review
            </button>
          )}
        </div>
      </div>
      {listed.length === 0 && (
        <p className="muted" data-testid="review-no-open">
          Nothing is open.{" "}
          <button
            className="link"
            onClick={() => {
              setFilter("all");
              allButton.current?.focus();
            }}
          >
            Show all
          </button>
        </p>
      )}
      {groupRows(listed).map((g) => (
        <section key={g.key} aria-labelledby={`review-group-${g.key}`} data-testid={`review-group-${g.key}`}>
          <h2 id={`review-group-${g.key}`}>{g.title}</h2>
          {g.parts.map((part) => (
            <div key={part.title ?? ""}>
              {part.title !== null && <h3 className="dreview-topic">{part.title}</h3>}
              <ul className="dreview-rows" role="list">
                {part.rows.map((row) => (
                  <ReviewRow key={row.item.id} row={row} level={part.title !== null ? 4 : 3} ctx={ctx} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
