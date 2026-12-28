/**
 * An import of C2 or C3, or the relationship labels, in parts (Wave 33b): the person's stored imports of what the page shows, the
 * card of the open one with a preview for each part (the BMO sheet, as for one request), and what dp makes of the answers with no
 * LLM: a draft, or suggestions on the cards of the guided import (Wave 15b). What is shown comes from the server's conversation;
 * nothing here sends a prompt.
 */

import { useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { api, ApiError } from "../api";
import { llmMode } from "../common/bmoConnect";
import { BmoCardsResult } from "../common/BmoCards";
import { BmoProposal } from "../common/BmoProposal";
import { BmoSheet } from "../common/BmoSheet";
import { confirmDialog } from "../common/dialogs";
import {
  answeredCount,
  asksToPlanAgain,
  coversWords,
  draftLabel,
  endName,
  inParts,
  isPartsOf,
  outdatedWords,
  partStateWords,
  partsRefusal,
  partTitle,
  sendsParts,
  type PartsOf,
} from "../common/importPartsText";
import { filesLeft } from "../common/bmoTurnsText";
import { errorMessage, notify } from "../common/notify";
import { plural } from "../common/plural";
import { useBmoConversations } from "../hooks/useBmo";
import type { AppState, BmoConversation, BmoConversationSummary, BmoConversationTurn, BmoStatus, ImportCardsResult, ImportDraftResult } from "../types";
import { ProblemsView, problemsOf, ResultNotice, type Problems } from "./ImportBringIn";
import { SHOWN_TO_ALL } from "./interviewBmoText";
import { focusFree } from "./InterviewParts";

type Route = "direct" | "handoff";

export interface ImportPartsHandle {
  /** Plan the parts of what the page shows. Nothing is sent by it. */
  plan(route: Route): void;
  /** An answer came in another way: why the last try did not work is over. */
  hush(): void;
}

interface Props {
  ref?: Ref<ImportPartsHandle>;
  of: PartsOf;
  state: AppState;
  bmo: BmoStatus | null;
  /** A draft was made. */
  onChanged(): void;
  onOpenDraft(id: string): void;
  onOpenChecklist(): void;
  /** The way onto the cards of the guided import; absent: not offered. */
  cards?: {
    /** The parts are asked for the cards, inside the guided import: the right to make a draft is needed only for a draft. */
    into: boolean;
    onMade(r: ImportCardsResult): void;
    onGoTo(section: string, page: string): void;
  };
}

/** The way to parts for who uses their own agent: there is no preview that could offer it. */
export function SplitByAgent({ disabled, onSplit }: { disabled: boolean; onSplit(): void }) {
  return (
    <p className="small row wrap" data-testid="split-by-agent">
      <span className="muted">Too large for one prompt?</span>
      <button type="button" className="small" onClick={onSplit} disabled={disabled} data-testid="split-by-agent-button">
        Split into parts
      </button>
    </p>
  );
}

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export function ImportParts({ ref, of, state, bmo, onChanged, onOpenDraft, onOpenChecklist, cards }: Props) {
  const ofKey = JSON.stringify(of);
  const keep = useCallback((c: BmoConversationSummary) => isPartsOf(c, JSON.parse(ofKey) as PartsOf), [ofKey]);
  const conversations = useBmoConversations(keep);
  const [conv, setConv] = useState<BmoConversation | null>(null);
  const [chosen, setChosen] = useState<Route | null>(null);
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ turn: BmoConversationTurn; again: boolean } | null>(null);
  /** What is being made of the answers. */
  const [making, setMaking] = useState<"draft" | "cards" | null>(null);
  const [made, setMade] = useState<ImportDraftResult | null>(null);
  const [onCards, setOnCards] = useState<ImportCardsResult | null>(null);
  const [problems, setProblems] = useState<Problems | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  // Every open, delete and plan takes the next number: what an older one brings back changes nothing. Leaving the page too.
  const latest = useRef(0);
  const abort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      latest.current++;
      abort.current?.abort();
    },
    [],
  );
  const root = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const removedNote = useRef<HTMLParagraphElement>(null);
  const focusOn = useRef<"cancel" | "next" | "card" | "list" | "removed" | null>(null);
  /** The button that was pressed for it: it may have the focus still, or again once the sheet is closed. */
  const pressed = useRef<Element | null>(null);
  const planningId = useId();
  useEffect(() => {
    const want = focusOn.current;
    if (!want || sheet) return;
    const at = (id: string) => root.current?.querySelector<HTMLElement>(`[data-focus="${id}"]`);
    const to =
      want === "cancel"
        ? cancel.current
        : want === "removed"
          ? removedNote.current
          : want === "list"
            ? (listHeading.current ?? root.current)
            : want === "card"
              ? at("card")
              : (at("next") ?? at("draft"));
    if (!to) return;
    focusOn.current = null;
    if (want === "cancel" || focusFree(pressed.current)) to.focus();
  });

  const direct = !!bmo && sendsParts(bmo);
  const set = bmo ? llmMode(bmo) : null;
  const route: Route = chosen === "handoff" || !direct ? "handoff" : (chosen ?? (set === "handoff" ? "handoff" : "direct"));
  const into = cards?.into ? { into: "cards" as const } : {};
  const noSend = partsRefusal(state, bmo, "send", route, !!cards?.into);
  const noDraft = partsRefusal(state, bmo, "draft", route);
  const noCards = !cards || partsRefusal(state, bmo, "cards", route) !== null;

  const reset = () => {
    setError(null);
    setMade(null);
    setOnCards(null);
    setProblems(null);
    setMaking(null);
    setRemoved(null);
  };

  /** Read a conversation and show it, unless the person has moved on meanwhile. Gives what is shown now. */
  const read = async (id: string, at = latest.current): Promise<BmoConversation | undefined> => {
    try {
      const c = await api.bmoConversation(id);
      if (at !== latest.current) return;
      setConv(c);
      return c;
    } catch (e) {
      if (at !== latest.current) return;
      if (e instanceof ApiError && e.status === 404) setConv(null);
      setError(errorMessage(e));
    }
  };
  const open = (id: string) => {
    if (planning) return;
    pressed.current = document.activeElement;
    reset();
    focusOn.current = "card";
    setConv(null);
    void read(id, ++latest.current);
  };
  const remove = async (c: BmoConversationSummary) => {
    if (planning) return;
    const yes = await confirmDialog({
      title: `Delete "${c.title}"?`,
      message: "The answers of its parts are removed. A draft made from them stays.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!yes) return;
    const at = latest.current;
    try {
      const { left } = await api.bmoDeleteConversation(c.id);
      if (left) notify.report(filesLeft(left));
      setConv((was) => (was?.id === c.id ? null : was));
      // Something else was opened or planned while it was deleted: that keeps the page and the keyboard.
      if (at !== latest.current) return void conversations.reload();
      if (conv?.id === c.id) {
        latest.current++;
        reset();
      }
    } catch (e) {
      // The import is still there, and the keyboard is still on its Delete button.
      notify.error(errorMessage(e));
      return void conversations.reload();
    }
    await conversations.reload();
    // The row and, with the last import, the list are gone: a line that says so takes the keyboard.
    focusOn.current = "removed";
    setRemoved(c.title);
  };

  /** Plan new parts, or (`again`) what the open import still waits for. Nothing is sent by it. */
  const runPlan = async (by: Route, again: string | null) => {
    if (planning) return;
    const at = ++latest.current;
    const why = partsRefusal(state, bmo, "send", by, !!cards?.into);
    reset();
    if (why) return setError(why);
    setChosen(by);
    if (!again) setConv(null);
    const ctl = new AbortController();
    abort.current = ctl;
    setPlanning(true);
    focusOn.current = "cancel";
    const how = { ...(by === "handoff" ? { route: "handoff" as const } : {}), ...into };
    try {
      const c = again ? await api.bmoPlanRest(again, how, ctl.signal) : await api.bmoPlanTurns({ ...of, ...how }, ctl.signal);
      if (at !== latest.current) return;
      setConv(c);
      focusOn.current = "next";
    } catch (e) {
      if (at !== latest.current) return;
      setError(isAbort(e) ? "Planning was cancelled. Nothing was stored." : inParts(errorMessage(e)));
      focusOn.current = again ? "card" : "list";
      if (again) void read(again, at);
    } finally {
      if (abort.current === ctl) {
        abort.current = null;
        setPlanning(false);
      }
    }
    void conversations.reload();
  };
  useImperativeHandle(ref, () => ({ plan: (by) => void runPlan(by, null), hush: () => setError(null) }));

  const openSheet = (t: BmoConversationTurn) => {
    if (planning || making) return;
    pressed.current = document.activeElement;
    setSheet({ turn: t, again: t.state === "answered" });
  };
  /** The card is read again before the sheet goes, so after an answer the keyboard lands on the part that is next now. */
  const closeSheet = async () => {
    void conversations.reload();
    const now = conv && (await read(conv.id));
    // Closed with no answer, or an answered part asked again: the keyboard goes back to the button that opened the sheet.
    if (sheet && !sheet.again && now?.turns.find((t) => t.n === sheet.turn.n)?.state === "answered") focusOn.current = "next";
    setSheet(null);
  };

  const make = async (what: "draft" | "cards") => {
    if (!conv || making || (what === "draft" ? noDraft : noCards)) return;
    const at = latest.current;
    reset();
    setMaking(what);
    try {
      if (what === "draft") {
        const r = await api.bmoMakeDraft(conv.id);
        if (at !== latest.current) return;
        setMade(r);
        onChanged();
      } else {
        const r = await api.bmoPutOnCards(conv.id);
        // Stored for everyone, whether this card still shows that import or not.
        cards?.onMade(r);
        if (at !== latest.current) return;
        setOnCards(r);
      }
    } catch (e) {
      if (at !== latest.current) return;
      const p = problemsOf(e);
      setProblems({ ...p, detail: inParts(p.detail), pasteBack: null });
    }
    setMaking(null);
    void read(conv.id, at);
    void conversations.reload();
  };

  const list = conversations.list;
  const elementName = (id: string) => state.elements.find((e) => e.id === id)?.name;
  const nameOf = (id: string) => endName(conv?.turns ?? [], id, elementName);
  const stored = list?.conversations ?? [];
  const nothing = !stored.length && !conv && !planning && !error && !removed && !list?.problem && !conversations.error;
  const answered = conv ? answeredCount(conv.turns) : 0;
  const total = conv?.turns.length ?? 0;
  const next = conv?.turns.find((t) => t.state === "waiting");
  const suggested = conv?.turns.map((t) => t.problem?.suggestedWindow).find((w) => w !== undefined);
  const draft = conv?.draft;
  const planAgainButton = (className: string, press: () => void) => (
    <button type="button" className={className} aria-disabled={planning || undefined} onClick={press} data-testid="parts-plan-again">
      Plan the parts again
    </button>
  );

  const endButton = (what: "draft" | "cards", label: string, main: boolean, testId: string) => (
    <button
      key={what}
      type="button"
      className={main && !next ? "primary" : undefined}
      data-focus={main ? "draft" : undefined}
      aria-disabled={making !== null || planning || undefined}
      aria-busy={making === what}
      aria-describedby={what === "cards" ? `${planningId}-all` : undefined}
      onClick={() => !planning && void make(what)}
      data-testid={testId}
    >
      {label}
    </button>
  );
  const draftButton = !noDraft && endButton("draft", draftLabel(answered, total, !!draft), !cards?.into || noCards, "parts-make-draft");
  const cardsButton = !noCards && endButton("cards", "Add the answers to the questions", !!cards?.into || !!noDraft, "parts-on-cards");

  // Still mounted: it takes a plan asked for from above.
  if (nothing) return null;
  return (
    <div className="import-parts" ref={root} tabIndex={-1} data-testid={of.task === "suggest-labels" ? "label-parts" : "level-parts"}>
      {(stored.length > 0 || conversations.error || list?.problem) && (
        <>
          <h3 ref={listHeading} tabIndex={-1}>
            Your imports in parts
          </h3>
          {conversations.error && <p className="error-text small">Could not read your imports in parts: {conversations.error}</p>}
          {list?.problem && <p className="warn-note small">{list.problem}</p>}
          {stored.length > 0 && (
            <ul className="import-drafts" data-testid="parts-list">
              {stored.map((c) => (
                <li key={c.id} data-testid="parts-item" aria-current={c.id === conv?.id || undefined}>
                  <div>
                    <strong>{c.title}</strong>
                    <div className="muted small">
                      {when(c.updated)} · {c.turns - c.waiting} of {plural(c.turns, "part")} answered
                      {c.draft && " · a draft was made"}
                      {c.id === conv?.id && " · open now"}
                    </div>
                  </div>
                  <span className="row">
                    <button
                      type="button"
                      className="small"
                      aria-label={`Open "${c.title}" of ${when(c.created)}`}
                      aria-disabled={planning || undefined}
                      onClick={() => open(c.id)}
                      data-testid="parts-open"
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className="ghost small"
                      aria-label={`Delete "${c.title}" of ${when(c.created)}`}
                      aria-disabled={planning || undefined}
                      onClick={() => void remove(c)}
                      data-testid="parts-delete"
                    >
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {removed && (
        <p className="muted small" ref={removedNote} tabIndex={-1} data-testid="parts-removed">
          Deleted "{removed}".
        </p>
      )}
      {planning && (
        <div className="row wrap">
          <p role="status" id={planningId} className="small" data-testid="parts-planning">
            <span className="spinner" aria-hidden="true" /> Planning the parts. This can take up to half a minute; nothing is sent.
          </p>
          {/* The keyboard comes here, so the button says what it cancels: a status that appears with its text may not be read. */}
          <button type="button" ref={cancel} aria-describedby={planningId} onClick={() => abort.current?.abort()} data-testid="parts-cancel">
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert" data-testid="parts-error">
          {error}
        </p>
      )}
      {conv && (
        <div className="import-parts-card" role="group" aria-label={`${conv.title}, in parts`} data-testid="parts-card">
          <h3 tabIndex={-1} data-focus="card">
            {conv.title}: {plural(total, "part")}, {answered} answered
          </h3>
          <p className="muted small">Each part is shown before it is sent. dp puts the answers together{cards?.into ? "" : " into one draft"}, with no LLM.</p>
          {direct && bmo?.enabled && (
            <label className="field inline small">
              <span>Each part goes</span>
              <select value={route} onChange={(e) => setChosen(e.target.value as Route)} data-testid="parts-route">
                <option value="direct">through BMO</option>
                <option value="handoff">through your own coding agent</option>
              </select>
            </label>
          )}
          {noSend && (
            <p className="warn-note small" data-testid="parts-no-send">
              {noSend}
            </p>
          )}
          <ol className="import-parts-rows">
            {conv.turns.map((t) => {
              const stale = outdatedWords(conv.turns, t);
              const covers = coversWords(t);
              return (
                <li key={t.n} data-testid="parts-row" data-state={t.state}>
                  <div className="small">
                    <strong>{partTitle(t)}</strong> <span className={t.problem && t.state === "waiting" ? "bmo-turns-failed" : "muted"}>· {partStateWords(t)}</span>
                    {t.estTokens !== undefined && <span className="muted"> · about {t.estTokens.toLocaleString("en-US")} tokens</span>}
                  </div>
                  {covers && <div className="small">{covers}</div>}
                  {t.split?.short && t.state === "waiting" && <div className="muted small">Some material of this part does not fit and is left out; its preview lists it.</div>}
                  {stale && (
                    <p className="warn-note small" data-testid="parts-outdated">
                      {stale}
                    </p>
                  )}
                  {t.proposal && <BmoProposal proposal={t.proposal} nameOf={nameOf} />}
                  {t.leftOut && t.leftOut.length > 0 && (
                    <details className="small">
                      <summary>Left out: {t.leftOut.length}</summary>
                      <ul>
                        {t.leftOut.map((l, i) => (
                          <li key={i}>
                            {l.what}: {l.reason}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {!noSend && (
                    <button
                      type="button"
                      className={t.n === next?.n ? "primary small" : "small"}
                      data-focus={t.n === next?.n ? "next" : undefined}
                      aria-label={t.state === "answered" ? `Ask this part again: ${partTitle(t)}` : undefined}
                      aria-disabled={planning || making !== null || undefined}
                      onClick={() => openSheet(t)}
                      data-testid={t.state === "answered" ? "parts-again" : "parts-preview"}
                    >
                      {t.state === "answered" ? "Ask this part again" : `Preview part ${t.split?.index ?? t.n}`}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          {suggested !== undefined && (
            <p className="small" data-testid="parts-window">
              A context window of {suggested.toLocaleString("en-US")} tokens may fit this model.
            </p>
          )}
          {draft && (
            <p className="small row wrap" data-testid="parts-draft-made">
              <span>
                A draft was made on {when(draft.at)} from {draft.parts.length} of {plural(total, "part")}.
              </span>
              {state.drafts.some((d) => d.id === draft.id) && made?.draftId !== draft.id && (
                <button type="button" className="small" onClick={() => onOpenDraft(draft.id)} data-testid="parts-open-draft">
                  Open the draft
                </button>
              )}
            </p>
          )}
          {noDraft && noCards ? (
            <p className="warn-note small" data-testid="parts-no-draft">
              {noDraft}
            </p>
          ) : (
            answered === 0 && <p className="muted small">{cards?.into ? "The answers can be added to the questions once one part is answered." : "A draft can be made once one part is answered."}</p>
          )}
          <div className="row wrap">
            {/* The one the page is about comes first, and takes the keyboard once every part is answered. */}
            {answered > 0 && (cards?.into ? [cardsButton, draftButton] : [draftButton, cardsButton])}
            {/* With every part answered too: a new scan can bring what no part covers, and the server says when there is nothing. */}
            {!noSend && planAgainButton("ghost small", () => void runPlan(route, conv.id))}
          </div>
          {answered > 0 && !noCards && (
            <p className="muted small" id={`${planningId}-all`}>
              {SHOWN_TO_ALL} They take the place of BMO's last answer about this.
            </p>
          )}
          <div role="status" data-testid="parts-cards-made">
            {onCards && <BmoCardsResult made={onCards.cards} notes={onCards.pasteNotes} modelName={elementName} onGoTo={cards?.onGoTo} />}
          </div>
          {problems && <ProblemsView problems={problems} testId="parts-problems" plain={cards?.into} />}
          {made && <ResultNotice result={made} onOpenDraft={onOpenDraft} onOpenChecklist={onOpenChecklist} />}
        </div>
      )}
      {sheet && conv && (
        <BmoSheet
          title={`Ask BMO: ${partTitle(sheet.turn).toLowerCase()}`}
          heading={`${partTitle(sheet.turn)} · ${conv.title}`}
          request={{ task: of.task, conversation: conv.id, turn: sheet.turn.n, ...(sheet.again ? { again: true as const } : {}), ...into }}
          permissions={state.permissions}
          route={route}
          endName={nameOf}
          onClose={() => void closeSheet()}
          onDone={() => setError(null)}
          refusedActions={(detail) =>
            asksToPlanAgain(detail) &&
            planAgainButton("primary", () => {
              setSheet(null);
              void runPlan(route, conv.id);
            })
          }
        />
      )}
    </div>
  );
}
