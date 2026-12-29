/**
 * Design reviews (REC-05, Wave 31): a page over the diagram where a person reviews a design by hand, without an LLM. The address
 * says what is shown (common/reviewText.ts): the reviews, the form that starts one (ReviewStart.tsx), or one review with its rows
 * (ReviewRow.tsx). A review is a set of rows on the checklist; each is answered with one of four words, and what dp itself finds
 * stands beside the answer. A draft's review is worked on in that draft; anywhere else its answers can be read. Not in a static export.
 */

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { KeptAnswer, ReviewPreset } from "../common/bmoReviewText";
import type { CommentsApi } from "../common/comments";
import { timeAgo } from "../common/timeAgo";
import { confirmDialog } from "../common/dialogs";
import { Icon } from "../common/icons";
import { notify } from "../common/notify";
import { plural } from "../common/plural";
import { groupRows, newReviewPage, progressPercent, progressText, reviewLock, reviewName, reviewPage, rowsLeft, rowState, verdictsText, whereText, type ReviewAt } from "../common/reviewText";
import { placeOf, unsavedIn, watchUnsaved, type Place } from "../common/unsavedRegistry";
import type { ChecklistApi } from "../hooks/useChecklist";
import type { FindingsApi } from "../hooks/useFindings";
import { useFindingTargets } from "../hooks/useFindingTargets";
import type { BmoRequest } from "../hooks/useBmo";
import type { BmoReviewsApi } from "../hooks/useBmoReviews";
import { returnSpot } from "../hooks/useNavigation";
import { useReview, type ReviewApi } from "../hooks/useReview";
import { dialogOpen } from "../panels/formParts";
import type { AppState, DesignReviewRequest, DesignReviewResponse, DesignReviewRow, DesignReviewSummary } from "../types";
import { ReviewAskPanel } from "./ReviewBmo";
import { ReviewRow, type RowCtx } from "./ReviewRow";
import { ReviewStart, type FormBmo } from "./ReviewStart";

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
  /** Another address of the page. `replace`: no step of its own (another scope in the form). */
  onGo(page: string, o?: { replace?: boolean }): void;
  /** The page goes on by itself, once the server answered what was asked at `from`: false, and nothing moves, when the person is somewhere else by now or has unsaved work there. */
  onGoOn(page: string, from: Place): boolean;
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
  /** Show a task on the checklist card. */
  onOpenTask(id: string): void;
  onOpenDecision(id: string): void;
  onOpenSticky(diagram: string, id: string): void;
  onOpenDoc(id: string, heading: string): void;
  /** BMO's answers about started reviews, kept while the app is open. */
  answers: BmoReviewsApi;
  /** Asking BMO from the form; null when this person may not run BMO. */
  formBmo: FormBmo | null;
  /** What the way into the form chose; `formKey` changes with each way in that chose something. */
  preset?: ReviewPreset;
  formKey: number;
  /** Show the request about a started review in the BMO sheet. */
  onAskReview(review: string, title: string, request: BmoRequest): void;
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
  // Deleted by somebody else while something typed in it is not saved: the rows stay, so that the text can be copied.
  const typed = useSyncExternalStore(watchUnsaved, () => unsavedIn("page:review"));
  const kept = review.gone && review.data !== null && typed;
  const data = review.gone && !kept ? null : review.data;
  const summary = data?.review ?? reviews?.find((r) => r.id === id) ?? null;

  // Escape closes the page, as on the Findings page: only for the page's own focus, not while something is being typed that takes
  // the key itself, and not from inside the form that starts a review, whose ticks would go.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!(t === document.body || !!root.current?.contains(t)) || t?.closest(".finding-form, .dreview-form, .dreview-start, [data-typing], [data-own-escape]")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // From one address of the page to another, what had the focus is gone. When the page opens, the app sees to it.
  const place = at.view === "one" ? at.id : at.view;
  const shown = useRef(place);
  /** What is read out at the address the page goes on to. */
  const sayThere = useRef("");
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    setSaid(sayThere.current);
    sayThere.current = "";
    root.current?.querySelector(".notes-body-wrap")?.scrollTo({ top: 0 });
    heading.current?.focus();
  }, [place]);

  /** The button that opens the review's version has the focus. It goes once the review is there in that version: the focus goes to the heading then. */
  const onOpener = useRef(false);
  useEffect(() => {
    if (!onOpener.current || document.activeElement !== document.body) return;
    onOpener.current = false;
    heading.current?.focus();
  });

  /** Start the review and show it, unless the person went elsewhere meanwhile: a notice says where it is then. */
  const start = async (body: DesignReviewRequest): Promise<boolean> => {
    const from = placeOf(window.location.href);
    const made = await review.start(body);
    if (!made) return false;
    if (p.onGoOn(reviewPage(made.review.id), from)) review.show(made);
    else notify.info(`The review of “${made.review.name}” is started. It is on the checklist, under “Design reviews”.`);
    return true;
  };
  const deleted = (from: Place) => {
    const what = "Review deleted.";
    if (p.onGoOn(reviewPage(), from)) sayThere.current = what;
    else setSaid(what);
  };

  const title = at.view === "list" ? "Design reviews" : at.view === "new" ? (lock && p.formBmo ? "Ask BMO about a part" : "Start a review") : summary ? `Review: ${summary.name}` : "Design review";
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
        {at.view === "list" && lock && p.formBmo && (
          <button onClick={() => onGo(newReviewPage())} data-testid="review-new-bmo">
            Ask BMO about a part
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
            {at.view === "new" && p.formBmo ? " You can still ask BMO: nothing goes on the checklist." : ""}
          </p>
        )}
        {at.view === "list" && <Reviews reviews={reviews} onOpen={(r) => onGo(reviewPage(r))} />}
        {at.view === "new" && (!lock || p.formBmo) && (
          <ReviewStart
            key={p.formKey}
            state={state}
            scope={at.scope}
            onScope={(scope) => onGo(newReviewPage(scope), { replace: true })}
            onStart={start}
            onOpenReference={p.onOpenReference}
            canStart={!lock}
            bmo={p.formBmo}
            preset={p.preset}
          />
        )}
        {id !== null && review.gone && (
          <p role="alert" className={kept ? "warning" : undefined} data-testid="review-gone">
            {kept ? "This review was deleted. What you typed is not saved. Copy your text to keep it." : `There is no review “${id}” here. It may have been deleted.`}
          </p>
        )}
        {id !== null && review.error && (
          <p className="error" role="alert">
            Could not load the review: {review.error}{" "}
            <button
              className="small"
              aria-busy={review.loading}
              onClick={() => {
                // The button goes once the review is there.
                heading.current?.focus();
                void review.reload();
              }}
              data-testid="review-retry"
            >
              Retry
            </button>
          </p>
        )}
        {review.removed && <p>This review is deleted.</p>}
        {id !== null && !review.data && !review.gone && !review.error && !review.removed && (
          <p className="muted" role="status">
            Loading…
          </p>
        )}
        {data && <OneReview key={data.review.id} data={data} review={review} lock={lock} say={setSaid} onDeleted={deleted} root={root} onOpener={onOpener} page={p} />}
      </div>
    </div>
  );
}

/** Every review, the newest first. */
function Reviews({ reviews, onOpen }: { reviews: DesignReviewSummary[] | null; onOpen(id: string): void }) {
  if (!reviews)
    return (
      <p className="muted" role="status">
        Loading…
      </p>
    );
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

interface OneProps {
  data: DesignReviewResponse;
  review: ReviewApi;
  lock: string | null;
  say(what: string): void;
  /** The review is deleted; `from`: where the person was when they asked for it. */
  onDeleted(from: Place): void;
  /** The element around the page. */
  root: RefObject<HTMLElement | null>;
  /** Whether the button that opens the review's version has the focus. */
  onOpener: RefObject<boolean>;
  page: Props;
}

function OneReview({ data, review, lock, say, onDeleted, root, onOpener, page: p }: OneProps) {
  const { state, comments, findings } = p;
  const { review: r, rows } = data;
  const uid = useId();
  const where = whereText(r);
  const here = r.where === "here" && !review.stale;
  const can = here && !lock;
  const openNow = rows.filter((x) => rowState(x.item) === "open").map((x) => x.item.id);
  // Back from a link of a row that has its answer: the row is there too.
  const [filter, setFilter] = useState<"open" | "all">(() => {
    const back = returnSpot();
    return can && openNow.length && (!back || openNow.includes(back)) ? "open" : "all";
  });
  // A row that was open stays in sight until the filter is chosen again: its note is written after the answer. One with something
  // half typed in it stays then too.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set(openNow));
  const newlyOpen = openNow.filter((x) => !kept.has(x));
  useEffect(() => {
    if (newlyOpen.length) setKept((k) => new Set([...k, ...newlyOpen]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the array is a new one at each render; its rows are what counts
  }, [newlyOpen.join(" ")]);
  /** The rows with a form open or a note that is not saved. */
  const beingWritten = (): string[] =>
    [...(root.current?.querySelectorAll<HTMLElement>("[data-review-row]") ?? [])].filter((r) => r.querySelector(".finding-form, .dreview-form, [data-typing]")).map((r) => r.dataset.reviewRow!);
  const listed = filter === "all" ? rows : rows.filter((x) => kept.has(x.item.id) || rowState(x.item) === "open");
  const allButton = useRef<HTMLButtonElement>(null);
  const askButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  /** What the review is about is still in the model. */
  const { scope } = r;
  const inModel = scope.type !== "element" || state.elements.some((e) => e.id === scope.id);
  const answers: KeptAnswer[] = here ? p.answers.of(r.id, state.model.ref) : [];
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
    gone: review.gone,
    dpHere: here,
    bmo: {
      state,
      answers,
      whole: r.scope.type === "project",
      handlers: {
        onReveal: p.onReveal,
        onOpenFile: p.onOpenFile,
        onOpenDecision: p.onOpenDecision,
        onOpenComment: p.onOpenThread,
        onOpenSticky: p.onOpenSticky,
        onOpenDoc: p.onOpenDoc,
      },
    },
    onOpenDecision: p.onOpenDecision,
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
    onOpenTask: p.onOpenTask,
  };

  const remove = async () => {
    const from = placeOf(window.location.href);
    const answers = r.answered ? ` with ${plural(r.answered, "answer")}` : "";
    const yes = await confirmDialog({
      title: "Delete this review?",
      message: `Its ${plural(r.total, "row")} ${r.total === 1 ? "goes" : "go"}${answers}, for everyone. The comments and follow-ups made from it stay. This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (yes && (await review.remove())) onDeleted(from);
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
              <button
                className="small"
                onClick={() => p.onOpenVersion(where.open!.model)}
                onFocus={() => (onOpener.current = true)}
                onBlur={() => (onOpener.current = false)}
                data-testid="review-open-version"
              >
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
                setKept(new Set([...openNow, ...beingWritten()]));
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
          {p.formBmo && here && !review.gone && inModel && (
            <button
              ref={askButton}
              className="small"
              aria-expanded={asking}
              onClick={() => setAsking((a) => !a)}
              // While the panel is open, Escape here closes the panel and not the page.
              data-own-escape={asking || undefined}
              onKeyDown={(e) => e.key === "Escape" && asking && (e.preventDefault(), setAsking(false))}
              data-testid="review-ask-bmo"
            >
              Ask BMO about these rows
            </button>
          )}
          {!lock && !review.gone && (
            <button className="small danger" onClick={() => void remove()} data-testid="review-delete">
              Delete this review
            </button>
          )}
        </div>
        {asking && here && (
          <ReviewAskPanel
            state={state}
            review={r}
            rows={rows}
            answers={answers}
            onAsk={(title, request) => p.onAskReview(r.id, title, request)}
            onClose={() => {
              setAsking(false);
              askButton.current?.focus();
            }}
          />
        )}
        {answers.length > 0 && (
          <p className="muted small" data-testid="review-bmo-kept">
            BMO&apos;s answers are gone when you reload the page.
          </p>
        )}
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
      {groupRows(listed).map((g, i) => (
        <section key={g.key} aria-labelledby={`${uid}-${i}`} data-testid={`review-group-${g.key}`}>
          <h2 id={`${uid}-${i}`}>{g.title}</h2>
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
