/**
 * Turns and conversations in the BMO chat (Wave 33): the plan of a question split into turns, the stored turns as the log shows
 * them, and the list of the person's own conversations. What is shown comes from the server's conversation; nothing here sends
 * a prompt. The rules are in bmoTurnsText.ts.
 */

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BmoConversation, BmoConversationList, BmoConversationSummary, BmoConversationTurn } from "../types";
import type { BmoTurnExtra } from "../hooks/useBmo";
import { BmoAnswer, type ChipHandlers } from "./BmoAnswer";
import { IncludeButton, LeftOutList, type AskAgainWith } from "./BmoSheet";
import { BMO_CONVERSATION_LIMITS } from "../types";
import { blocksOf, canAskAgain, canPlanRest, namedLeftOut, nextOfSplit, planRestPressing, planTitle, stateWords, turnTitle, type SplitBlockData } from "./bmoTurnsText";
import { confirmDialog } from "./dialogs";
import { plural } from "./plural";
import { useDismiss } from "./useDismiss";

/** More names than this in one part are folded behind "and N more". */
const COVERS_SHOWN = 6;

/** One message of the log. */
export function ChatMessage({ role, children }: { role: "you" | "bmo" | "note"; children: ReactNode }) {
  return (
    <div className={`bmo-msg ${role}`} data-testid="bmo-chat-message" data-role={role}>
      {children}
    </div>
  );
}

export function RefChips({ refs, onReveal }: { refs: { id: string; name: string }[]; onReveal(id: string): void }) {
  if (!refs.length) return null;
  return (
    <div className="bmo-chat-chips">
      {refs.map((r) => (
        <button key={r.id} className="chip bmo-ref" onClick={() => onReveal(r.id)} title="Show on the diagram" data-testid={`bmo-chat-msg-ref-${r.id}`}>
          {r.name}
        </button>
      ))}
    </div>
  );
}

export interface TurnLogProps {
  conversation: BmoConversation;
  extras: ReadonlyMap<string, BmoTurnExtra>;
  handlers: ChipHandlers & { onReveal(id: string): void };
  /** The name of an element or relationship, when the model shown has it. */
  nameOf(id: string): string | undefined;
  /** Something is being sent or planned: the buttons that would start another wait. */
  busy: boolean;
  /** A preview stands below, with the button that sends it: that is the main one then. */
  previewing: boolean;
  canAdmin: boolean;
  askAgain(turn: BmoConversationTurn): AskAgainWith;
  onPreviewTurn(turn: BmoConversationTurn, again?: true): void;
  onPlanRest(): void;
  /** The split (its group) whose last turn preview failed or was too large. */
  unfit: number | null;
  /** What only this tab has and belongs after the turns up to number `n`. */
  after(from: number, to: number): ReactNode;
}

export function TurnLog(p: TurnLogProps) {
  return (
    <>
      {blocksOf(p.conversation).map((b) =>
        b.kind === "ask" && b.turn.notShown ? (
          // The question text is dp's own here: what was asked, and the answer, are from when the person's role showed them something else.
          <div key={`ask-${b.turn.n}`} className="bmo-turns-block" data-testid="bmo-turn-not-shown">
            <ChatMessage role="note">
              <p className="bmo-msg-text">{b.turn.question}</p>
            </ChatMessage>
            {p.after(b.turn.n, b.turn.n)}
          </div>
        ) : b.kind === "ask" ? (
          <div key={`ask-${b.turn.n}`} className="bmo-turns-block">
            <Question turn={b.turn} {...p} />
            <TurnAnswer turn={b.turn} {...p} />
            {p.after(b.turn.n, b.turn.n)}
          </div>
        ) : (
          <div key={`split-${b.group}`} className="bmo-turns-block">
            <Question turn={b.turns[0]!} {...p} />
            <SplitLog block={b} {...p} />
            {p.after(b.turns[0]!.n, b.turns.at(-1)!.n)}
          </div>
        ),
      )}
    </>
  );
}

function Question({ turn, nameOf, handlers }: { turn: BmoConversationTurn } & TurnLogProps) {
  return (
    <ChatMessage role="you">
      <p className="bmo-msg-text">{turn.question}</p>
      <RefChips refs={(turn.refs ?? []).map((id) => ({ id, name: nameOf(id) ?? id }))} onReveal={handlers.onReveal} />
    </ChatMessage>
  );
}

function SplitLog({ block, ...p }: { block: SplitBlockData } & TurnLogProps) {
  const single = !block.combine;
  const combined = block.combine?.state === "answered" ? block.combine : null;
  const parts = block.parts.filter((t) => t.state === "answered").map((t) => <TurnAnswer key={`${t.split!.index}`} turn={t} block={block} title={single ? undefined : turnTitle(t)} {...p} />);
  return (
    <>
      {combined ? (
        <>
          {/* Folded: the combined answer is what is read first. */}
          <details className="bmo-turns-parts" data-testid="bmo-turns-parts">
            <summary>{plural(block.parts.length, "part")}</summary>
            {parts}
          </details>
          <TurnAnswer turn={combined} block={block} title="Combined answer" {...p} />
        </>
      ) : (
        parts
      )}
      {nextOfSplit(block) && <PlanCard block={block} {...p} />}
    </>
  );
}

function TurnAnswer({ turn, block, title, ...p }: { turn: BmoConversationTurn; block?: SplitBlockData; title?: string } & TurnLogProps) {
  const known = turn.hash ? p.extras.get(turn.hash) : undefined;
  // The same prompt asked again, here or in another tab, has the same hash and another answer.
  const extra = known && known.at === turn.at ? known : undefined;
  const answer = extra?.answer ?? turn.answer;
  if (!answer) return null;
  const leftOut = turn.leftOut ?? [];
  const askAgain = p.askAgain(turn);
  const again = !!block && canAskAgain(p.conversation, block, turn);
  const nothing = answer.shown.length === 0;
  const meta = extra?.meta ?? turn.model;
  return (
    <ChatMessage role="bmo">
      {title && (
        <p className="bmo-turns-title" data-testid="bmo-turns-answer-title">
          <strong>{title}</strong>
        </p>
      )}
      <BmoAnswer
        answer={answer}
        model={turn.model}
        provider={turn.provider}
        {...p.handlers}
        scope={block ? `${p.conversation.id}:${block.group}` : undefined}
        part={turn.kind === "part" ? turn.split?.index : undefined}
        unknownExtra={(u) => (
          <>
            {namedLeftOut(u, leftOut, p.nameOf).map((l) => (
              <span key={l.include} className="bmo-turns-unknown">
                <IncludeButton item={l} askAgain={askAgain} />
              </span>
            ))}
          </>
        )}
      />
      {leftOut.length > 0 && (
        <div className="small muted">
          <LeftOutList leftOut={leftOut} askAgain={askAgain} testId="bmo-turns-left-out" />
        </div>
      )}
      {again && (
        <div>
          {nothing && <p className="small">This answer has no statement with a valid citation.</p>}
          <button type="button" className={nothing ? "small" : "ghost tiny"} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onPreviewTurn(turn, true)} data-testid="bmo-turns-again">
            {turn.kind === "combine" ? "Combine the answers again" : "Ask this part again"}
          </button>
        </div>
      )}
      {meta && <p className="muted small">{meta}</p>}
    </ChatMessage>
  );
}

function Covers({ covers, of }: { covers: { id: string; name: string }[]; of: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? covers : covers.slice(0, COVERS_SHOWN);
  const more = covers.length - COVERS_SHOWN;
  return (
    <span className="bmo-turns-covers">
      {shown.map((c) => c.name).join(", ")}
      {more > 0 && (
        <>
          {" "}
          <button
            type="button"
            className="ghost tiny"
            aria-expanded={all}
            // Several parts have this button: the name says which one.
            aria-label={`${all ? "show fewer" : `and ${more} more`} in ${of}`}
            onClick={() => setAll((a) => !a)}
            data-testid="bmo-turns-more"
          >
            {all ? "show fewer" : `and ${more} more`}
          </button>
        </>
      )}
    </span>
  );
}

function PlanCard({ block, ...p }: { block: SplitBlockData } & TurnLogProps) {
  const next = nextOfSplit(block)!;
  const single = !block.combine;
  const started = block.parts.some((t) => t.state === "answered");
  const label = next.kind === "combine" ? "Preview the combined answer" : single ? "Preview the turn" : started ? "Preview next" : `Preview part ${next.split!.index}`;
  const rest = canPlanRest(p.conversation, block);
  const window = block.turns.map((t) => t.problem?.suggestedWindow).find((w) => w !== undefined);
  return (
    <div className="bmo-chat-card bmo-turns-plan" role="group" aria-label={planTitle(block)} data-testid="bmo-turns-plan">
      <p>
        <strong>{planTitle(block)}</strong>
      </p>
      <ol className="bmo-turns-rows">
        {block.turns.map((t) => (
          <li key={t.n} data-testid="bmo-turns-row" data-kind={t.kind} data-state={t.state}>
            <span>
              <strong>{turnTitle(t)}</strong> <span className={t.problem && t.state === "waiting" ? "bmo-turns-failed" : "muted"}>· {stateWords(block, t)}</span>
              {t.estTokens !== undefined && <span className="muted"> · about {t.estTokens.toLocaleString("en-US")} tokens</span>}
            </span>
            {t.split?.covers && <Covers covers={t.split.covers} of={turnTitle(t)} />}
            {t.split?.short && t.state === "waiting" && <span className="muted">Some material of this part does not fit and is left out; its preview lists it.</span>}
          </li>
        ))}
      </ol>
      {window !== undefined && (
        <p className="small" data-testid="bmo-turns-window">
          A context window of {window.toLocaleString("en-US")} tokens may fit this model.{" "}
          {p.canAdmin && (
            <>
              The window is typed in the <a href="#/settings/credentials">BMO settings</a>.
            </>
          )}
        </p>
      )}
      <div className="row wrap">
        <button type="button" className={p.previewing ? "small" : "primary small"} aria-disabled={p.busy || undefined} onClick={() => !p.busy && p.onPreviewTurn(next)} data-testid="bmo-turns-next">
          {label}
        </button>
        {rest && (
          <button
            type="button"
            className={planRestPressing(block, p.unfit === block.group) ? "small" : "ghost small"}
            aria-disabled={p.busy || undefined}
            onClick={() => !p.busy && p.onPlanRest()}
            data-testid="bmo-turns-plan-rest"
          >
            Plan the rest again
          </button>
        )}
      </div>
    </div>
  );
}

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The header button and its panel: open or delete one of the person's own conversations. */
export function ConversationMenu({
  list,
  error,
  currentId,
  busy,
  onShow,
  onOpen,
  onDelete,
}: {
  list: BmoConversationList | null;
  error: string | null;
  currentId: string | null;
  busy: boolean;
  /** The panel opens: the list is read again. */
  onShow(): void;
  onOpen(id: string): void;
  onDelete(id: string): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Not while the confirm is up: its Escape and its buttons are outside the panel.
  const ref = useDismiss<HTMLSpanElement>(open && !confirming, (why) => {
    setOpen(false);
    if (why === "escape") button.current?.focus();
  });
  const panel = useRef<HTMLDivElement>(null);
  // Never taller than the chat has room for: the chat clips what reaches below it, at 200% zoom most of the list.
  useLayoutEffect(() => {
    const el = panel.current;
    const chat = el?.closest(".bmo-chat");
    if (el && chat) el.style.maxHeight = `min(60vh, ${Math.floor(chat.getBoundingClientRect().bottom - el.getBoundingClientRect().top) - 8}px)`;
  });
  const remove = async (c: BmoConversationSummary) => {
    setConfirming(true);
    const yes = await confirmDialog({ title: `Delete the conversation "${c.title}"?`, message: "Its questions and answers are removed.", confirmLabel: "Delete", danger: true });
    if (yes) await onDelete(c.id);
    setConfirming(false);
    // Kept, the dialog gives the focus back to the row's button. Deleted, the row is gone with it.
    if (yes) window.setTimeout(() => heading.current?.focus(), 0);
  };
  return (
    <span
      ref={ref}
      className="bmo-conv"
      // The panel covers the log: it does not stay open over what the keyboard has moved on to.
      onBlur={(e) => {
        if (open && !confirming && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="ghost tiny"
        aria-expanded={open}
        onClick={() => {
          if (!open) onShow();
          setOpen((o) => !o);
        }}
        data-testid="bmo-conv-toggle"
      >
        Conversations
      </button>
      {open && (
        <div ref={panel} className="float bmo-conv-panel" role="group" aria-label="Your conversations" data-testid="bmo-conv-panel">
          <h3 ref={heading} tabIndex={-1}>
            Your conversations
          </h3>
          {error && <p className="error-text small">Could not read the conversations: {error}</p>}
          {list?.problem && (
            <p className="warn-note small" data-testid="bmo-conv-problem">
              {list.problem}
            </p>
          )}
          {!list && !error && <p className="muted small">Reading…</p>}
          {list && !list.conversations.length && (
            <p className="muted small" data-testid="bmo-conv-empty">
              No conversation is stored yet.
            </p>
          )}
          {list && list.conversations.length > 0 && (
            <ul>
              {list.conversations.map((c) => (
                <li key={c.id} data-testid="bmo-conv-item" aria-current={c.id === currentId || undefined}>
                  <button type="button" className="ghost bmo-conv-open" aria-disabled={busy || undefined} onClick={() => !busy && (setOpen(false), onOpen(c.id))} data-testid="bmo-conv-open">
                    <span className="bmo-conv-name">{c.title}</span>
                    <span className="muted small">
                      {when(c.updated)} · {plural(c.turns, "turn")}
                      {c.waiting > 0 && ` · ${c.waiting} waiting`}
                      {c.id === currentId && " · open now"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="ghost tiny"
                    aria-label={`Delete the conversation "${c.title}"`}
                    aria-disabled={busy || undefined}
                    onClick={() => !busy && void remove(c)}
                    data-testid="bmo-conv-delete"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
          {list && list.skipped > 0 && (
            <p className="muted small" data-testid="bmo-conv-skipped">
              {plural(list.skipped, "file")} in the folder could not be read and {list.skipped === 1 ? "is" : "are"} not shown.
            </p>
          )}
          <p className="muted small">Only you see these. The newest {BMO_CONVERSATION_LIMITS.kept} are kept.</p>
        </div>
      )}
    </span>
  );
}
