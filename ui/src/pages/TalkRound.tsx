/**
 * One round of "Talk it through" (Wave 20): one part of the main model. Why there is a round, BMO's statements and questions of
 * each run, and what can be done next. A run is asked through the same window as every other BMO request: what would be sent is
 * shown first, and nothing goes before the person confirms it.
 */

import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { BmoAnswer, type ChipHandlers } from "../common/BmoAnswer";
import { needsText } from "../common/permissionText";
import { useBmoStatements } from "../common/BmoStatements";
import { llmMode } from "../common/bmoConnect";
import { BmoSheet } from "../common/BmoSheet";
import { ConnectedLlm, ConnectLlm } from "../common/ConnectLlm";
import { Icon } from "../common/icons";
import { plural } from "../common/plural";
import { useBmoStatus } from "../hooks/useBmo";
import type { TalkApi } from "../hooks/useTalk";
import {
  arrivedText,
  countsText,
  GONE_ROUND,
  hasAnswer,
  heldText,
  KIND_WORDS,
  leftOutText,
  NO_QUESTIONS_LEFT,
  NOT_SHOWN_TURN,
  nextRound,
  onlyAsksText,
  openQuestions,
  roundState,
  TANGLE_WORDS,
  turnProblemText,
  typedAnswers,
  waitingCount,
  waitingTurn,
  WRITTEN_BEFORE,
  type TalkChange,
} from "../common/talkText";
import { LLM_OFF, NEEDS_LLM, type AppState, type BmoStatement, type BmoTalk, type BmoTalkQuestion, type BmoTalkReply, type BmoTalkRound, type BmoTalkTurn } from "../types";
import { TalkQuestion } from "./TalkQuestion";
import { TalkUse, type TalkUses } from "./TalkUse";

interface Props {
  talk: BmoTalk;
  round: BmoTalkRound;
  api: TalkApi;
  state: AppState;
  chips: ChipHandlers;
  /** Put into the live region. */
  say(text: string): void;
  /** What is typed under a question and not saved; null: nothing. */
  typing(turn: number, q: BmoTalkQuestion, text: string | null): void;
  /** Go to the round of a part. */
  show(id: string): void;
  uses: TalkUses;
  /** Why the typed answers cannot go into the description box; null: they can. */
  describeOff: string | null;
  /** Put them into the box and open it. */
  describe(lines: string[], picked: number): void;
}

/** What a press of an Ask button becomes: a turn that is there already, or a new one (`more`: more questions). */
type Ask = { turn: number } | { more: boolean };

export function TalkRound({ talk, round, api, state, chips, say, typing, show, uses, describeOff, describe }: Props) {
  const { status, error: statusError, reload: checkAgain } = useBmoStatus();
  const mayRun = state.permissions.includes("bmo.run");
  const [sheet, setSheet] = useState<{ conversation: string; turn: number } | null>(null);
  const [connect, setConnect] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, rerouted] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLDivElement>(null);
  const ids = useId();

  const mode = status ? llmMode(status) : null;
  const off = mode === "off" || mode === "blocked" ? status!.canRun.reason || status!.routeReady.reason || "BMO is not available." : null;
  const waiting = waitingTurn(round);
  // Its prompt is in files for the person's agent, whose answer can come later. One that was only looked at is made anew when BMO is asked.
  const written = !!waiting?.written;
  const answered = hasAnswer(round);
  const after = nextRound(talk.rounds, round.id);
  const typed = typedAnswers(round);

  /** A change of the talk; a refusal is shown at the top of the round. */
  const change = async (c: TalkChange): Promise<BmoTalk | null> => {
    setError(null);
    const r = await api.change(c);
    if (r.ok) return r.talk;
    setError(r.message);
    return null;
  };

  const openSheet = async (ask: Ask) => {
    setError(null);
    if ("turn" in ask) {
      if (talk.conversation) setSheet({ conversation: talk.conversation, turn: ask.turn });
      return;
    }
    const now = await change({ do: "open", round: round.id, ...(ask.more ? { more: true as const } : {}) });
    const made = now?.rounds.find((r) => r.id === round.id);
    const turn = made && waitingTurn(made);
    if (!now?.conversation || !turn) return;
    setSheet({ conversation: now.conversation, turn: turn.n });
  };
  const ask = (a: Ask) => {
    if (off || !mode || api.busy) return;
    // No LLM yet: the card first, so that nothing is prepared that cannot be asked.
    if (mode === "connect") return setConnect(a);
    void openSheet(a);
  };

  const askButton = (a: Ask, text: string, testId: string, primary = true) => (
    <button
      type="button"
      // With no LLM the card below has the step that comes first.
      className={primary && !(connect && mode === "connect") ? "primary" : undefined}
      onClick={() => ask(a)}
      aria-disabled={!!off || !mode || api.busy || undefined}
      aria-describedby={off || (statusError && !status) || mode === "connect" ? `${ids}-llm` : undefined}
      data-testid={testId}
    >
      {text}
    </button>
  );

  /** The button that opened a window or a card is often another one by the time it closes: stand at the one that is there now. */
  const backToAsk = () =>
    window.setTimeout(() => {
      if (document.activeElement !== document.body) return;
      (root.current?.querySelector<HTMLElement>('[data-testid="talk-ask"], [data-testid="talk-more"]') ?? next.current)?.focus();
    }, 0);
  const toTurn = (n: number) => root.current?.querySelector<HTMLElement>(`[data-turn="${n}"] h3`)?.focus();
  /** The answer is stored: read the talk again, close the window and stand at the answer. */
  const arrived = async (turn: number) => {
    const now = await api.load();
    flushSync(() => setSheet(null));
    const made = now?.rounds.find((r) => r.id === round.id)?.turns.find((t) => t.n === turn);
    if (made) say(arrivedText(made));
    // After the window has given the focus back.
    window.setTimeout(() => toTurn(turn), 0);
  };

  /** After a saved answer: the next open question of the page, else what can be done next. */
  const moveOn = (card: HTMLElement, moveFocus: boolean) => {
    say("Saved.");
    if (!moveFocus) return;
    const open = [...(root.current?.querySelectorAll<HTMLElement>('[data-open="true"]') ?? [])];
    const following = open.find((c) => card.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) ?? open[0];
    const to = following?.querySelector<HTMLElement>("h4") ?? next.current?.querySelector<HTMLElement>("button.primary") ?? next.current?.querySelector<HTMLElement>("button") ?? next.current;
    to?.focus();
  };

  // One button for both ways, so that pressing it does not take it away from under the focus.
  const skipButton = (
    <button
      type="button"
      onClick={() => void change({ do: "skip", round: round.id, skip: round.state !== "skipped" }).then((done) => done && say(round.state === "skipped" ? "Not skipped any more." : "Skipped."))}
      data-testid={round.state === "skipped" ? "talk-unskip-round" : "talk-skip-round"}
    >
      {round.state === "skipped" ? "Do not skip this part" : "Skip this part"}
    </button>
  );

  const how = roundState(round);
  // The sentence above says the first one already (of a component: the loop).
  const tangles = round.tangles.filter((t, i) => !(round.by === "plan" && i === 0 && (round.kind !== "component" || t === "cycle")));
  return (
    <div ref={root} className="talk-round" data-testid="talk-round" data-round={round.id}>
      <header>
        <h2 tabIndex={-1} data-testid="talk-round-name">
          {round.name}
        </h2>
        <p className="row wrap small">
          <span className="pill-badge">{KIND_WORDS[round.kind]}</span>
          {round.parent && <span className="muted">in {round.parent.name}</span>}
          <span className="talk-state" data-testid="talk-round-state">
            <Icon name={how.icon} size={12} /> {how.words}
          </span>
        </p>
        <p className="small" data-testid="talk-why-round">
          {round.why}
        </p>
        <p className="muted small" data-testid="talk-counts">
          {countsText(round.counts)}
        </p>
        {tangles.length > 0 && (
          <ul className="muted small talk-tangles" data-testid="talk-tangles">
            {tangles.map((t) => (
              <li key={t}>{TANGLE_WORDS[t]}</li>
            ))}
          </ul>
        )}
      </header>
      {round.gone && (
        <p className="warn-note small" data-testid="talk-gone">
          {GONE_ROUND}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert" data-testid="talk-refused">
          {error}
        </p>
      )}

      {round.turns.map((t, i) => (
        <Turn
          key={t.n}
          turn={t}
          title={t.more ? "More questions" : i === 0 ? "BMO's answer" : "BMO's next answer"}
          chips={chips}
          readOnly={!mayRun}
          reply={(question, value) => api.change({ do: "reply", turn: t.n, question, reply: value }).then((r) => (r.ok ? null : r.message))}
          keep={(statement, keep) => void change({ do: "keep", turn: t.n, statement, keep }).then((done) => done && say(keep ? "Kept for the next rounds." : "Not kept any more."))}
          moveOn={moveOn}
          say={say}
          typing={(q, text) => typing(t.n, q, text)}
          round={round}
          uses={uses}
        />
      ))}

      {typed.lines.length > 0 && (
        <div className="row wrap talk-describe">
          <button
            type="button"
            aria-disabled={describeOff ? true : undefined}
            aria-describedby={describeOff ? `${ids}-describe` : undefined}
            onClick={() => !describeOff && describe(typed.lines, typed.picked)}
            data-testid="talk-describe"
          >
            Turn into model changes…
          </button>
          {describeOff && (
            <span className="muted small" id={`${ids}-describe`} data-testid="talk-describe-off">
              {describeOff}
            </span>
          )}
        </div>
      )}

      <div ref={next} tabIndex={-1} className="talk-next">
        {status && !off && mayRun && <ConnectedLlm status={status} onChange={() => rerouted((n) => n + 1)} />}
        {off && mayRun && (
          <p className="small" id={`${ids}-llm`} data-testid="talk-llm-off">
            {status && !status.enabled ? LLM_OFF : off}
          </p>
        )}
        {mode === "connect" && mayRun && !connect && (
          <p className="small" id={`${ids}-llm`} data-testid="talk-needs-llm">
            {NEEDS_LLM}
          </p>
        )}
        {statusError && !status && mayRun && (
          <p className="error-text small" role="alert" id={`${ids}-llm`} data-testid="talk-status-error">
            Could not check BMO: {statusError}{" "}
            <button type="button" className="small" onClick={checkAgain}>
              Try again
            </button>
          </p>
        )}
        {!mayRun && (
          <p className="muted small" data-testid="talk-no-run">
            Your role cannot ask BMO here.{needsText(state, "bmo.run")} You can read what is on this page.
          </p>
        )}
        {waiting?.problem && (
          <p className="warn-note small" data-testid="talk-turn-problem">
            {turnProblemText(waiting.problem)}
          </p>
        )}
        {/* A part that is gone cannot be asked about any more: it can still be skipped. */}
        {mayRun && round.gone && (round.state === "waiting" || round.state === "skipped") && <div className="row wrap">{skipButton}</div>}
        {mayRun && !round.gone && (
          <>
            <div className="row wrap">
              {written ? (
                <>
                  {askButton({ turn: waiting!.n }, "Show what will be sent", "talk-ask")}
                  {askButton({ more: !!waiting!.more }, "Prepare it again with what was said since", "talk-ask-again", false)}
                </>
              ) : !answered ? (
                askButton({ more: false }, "Ask BMO about this part", "talk-ask")
              ) : (
                (waiting || round.cap > 0) && askButton({ more: true }, "More questions", "talk-more", false)
              )}
              {after && (
                <button type="button" className={answered && !written ? "primary" : undefined} onClick={() => show(after.id)} data-testid="talk-next-round">
                  Next part: {after.name}
                </button>
              )}
            </div>
            {written && (
              <p className="muted small" data-testid="talk-written-before">
                {WRITTEN_BEFORE}
              </p>
            )}
            {answered && !waiting && round.cap === 0 && (
              <p className="muted small" data-testid="talk-no-more">
                {NO_QUESTIONS_LEFT}
              </p>
            )}
            <div className="row wrap">
              {round.state !== "done" && skipButton}
              {/* A part whose questions all have an answer is done whatever is pressed, so there is no button then. */}
              {round.state !== "skipped" && waitingCount(round) > 0 && (
                <button
                  type="button"
                  onClick={() => void change({ do: "done", round: round.id, done: round.state !== "done" }).then((done) => done && say(round.state === "done" ? "Not done yet." : "Done."))}
                  data-testid="talk-done-round"
                >
                  {round.state === "done" ? "Not done with this part yet" : "Done with this part"}
                </button>
              )}
            </div>
          </>
        )}
        {connect && mode === "connect" && status && (
          <ConnectLlm
            status={status}
            reason={status.canRun.reason ?? status.routeReady.reason}
            onHandoff={() => {
              const a = connect;
              setConnect(null);
              rerouted((n) => n + 1);
              void openSheet(a);
            }}
            onNotNow={() => {
              setConnect(null);
              backToAsk();
            }}
          />
        )}
        {mayRun && round.deeper.length > 0 && !round.gone && (
          <div data-testid="talk-deeper">
            <h3>Go deeper</h3>
            <p className="muted small">Parts inside this one that have no round yet. Pick one to add a round for it.</p>
            <div className="row wrap">
              {round.deeper.map((d) => (
                <button key={d.id} type="button" className="small" onClick={() => void change({ do: "add", round: d.id }).then((done) => done && show(d.id))} data-testid={`talk-deeper-${d.id}`}>
                  Go deeper: {d.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {sheet && (
        <BmoSheet
          title={`Ask BMO about ${round.name}`}
          request={{ task: "talk", conversation: sheet.conversation, turn: sheet.turn }}
          permissions={state.permissions}
          onClose={() => {
            setSheet(null);
            void api.load();
            backToAsk();
          }}
          onRerouted={() => rerouted((n) => n + 1)}
          textActions={(_, close) => (
            <button type="button" onClick={close} data-testid="talk-sheet-back">
              Back to the talk
            </button>
          )}
          onDone={(r) => {
            // Not stored: the window stays, so that the answer can still be read and copied.
            if (r.output === "text" && r.conversation?.stored !== false) void arrived(sheet.turn);
          }}
          {...chips}
        />
      )}
    </div>
  );
}

function Turn({
  turn,
  title,
  chips,
  readOnly,
  reply,
  keep,
  moveOn,
  say,
  typing,
  round,
  uses,
}: {
  round: BmoTalkRound;
  uses: TalkUses;
  turn: BmoTalkTurn;
  title: string;
  chips: ChipHandlers;
  readOnly: boolean;
  reply(question: number, value: BmoTalkReply | null): Promise<string | null>;
  keep(statement: number, keep: boolean): void;
  moveOn(card: HTMLElement, moveFocus: boolean): void;
  say(text: string): void;
  typing(q: BmoTalkQuestion, text: string | null): void;
}) {
  if (turn.notShown)
    return (
      <p className="warn-note small" data-testid="talk-not-shown">
        {NOT_SHOWN_TURN}
      </p>
    );
  if (turn.state !== "answered" || !turn.answer) return null;
  return <Answered turn={turn} answer={turn.answer} title={title} chips={chips} readOnly={readOnly} reply={reply} keep={keep} moveOn={moveOn} say={say} typing={typing} round={round} uses={uses} />;
}

/** A statement's chips without its text: the reason of a question is shown by the card. */
function Cites({ why, turn, chips }: { why: BmoStatement; turn: BmoTalkTurn; chips: ChipHandlers }) {
  const { chip, dialog } = useBmoStatements(turn.answer!, chips);
  return (
    <span className="bmo-cites">
      {dialog}
      {why.cites.map(chip)}
    </span>
  );
}

function Answered({
  turn,
  answer,
  title,
  chips,
  readOnly,
  reply,
  keep,
  moveOn,
  say,
  typing,
  round,
  uses,
}: {
  round: BmoTalkRound;
  uses: TalkUses;
  turn: BmoTalkTurn;
  answer: NonNullable<BmoTalkTurn["answer"]>;
  title: string;
  chips: ChipHandlers;
  readOnly: boolean;
  reply(question: number, value: BmoTalkReply | null): Promise<string | null>;
  keep(statement: number, keep: boolean): void;
  moveOn(card: HTMLElement, moveFocus: boolean): void;
  say(text: string): void;
  typing(q: BmoTalkQuestion, text: string | null): void;
}) {
  const kept = new Set(turn.kept ?? []);
  const asked = turn.asked;
  const left = asked && leftOutText(asked.leftOut);
  const keepButton = (s: BmoStatement): ReactNode =>
    !readOnly && (
      <>
        {" "}
        <button
          type="button"
          className={`tiny talk-keep${kept.has(s.index) ? " active" : ""}`}
          aria-label={`${kept.has(s.index) ? "Kept" : "Keep"} for the next rounds: ${s.text.replace(/\*\*|`/g, "")}`}
          title={kept.has(s.index) ? "Kept for the next rounds. Press to stop keeping it." : "Keep for the next rounds"}
          data-kept={kept.has(s.index) || undefined}
          onClick={() => keep(s.index, !kept.has(s.index))}
          data-testid="talk-keep"
        >
          <Icon name={kept.has(s.index) ? "check" : "pin"} size={11} /> {kept.has(s.index) ? "Kept" : "Keep"}
        </button>
      </>
    );
  const { statement, dialog } = useBmoStatements(answer, chips, { after: keepButton });
  const waiting = readOnly ? 0 : openQuestions(turn).length;
  // A run may ask and say nothing: that is an answer, and no count of statements is about it.
  const onlyAsks = answer.shown.length + answer.heldBack.length + answer.unknowns.length === 0 && !!asked?.questions.length;
  const section = useRef<HTMLElement>(null);
  const uid = useId();
  const toQuestion = () => {
    const first = section.current?.querySelector<HTMLElement>('[data-open="true"] h4');
    first?.scrollIntoView({ block: "center" });
    first?.focus({ preventScroll: true });
  };
  return (
    <section ref={section} className="talk-turn" data-turn={turn.n} data-return={`turn-${turn.n}`} data-testid="talk-turn">
      <h3 tabIndex={-1}>{title}</h3>
      {waiting > 0 && (
        <p>
          <button type="button" className="small" onClick={toQuestion} data-testid="talk-to-questions">
            {plural(waiting, "question")} to answer
          </button>
        </p>
      )}
      {dialog}
      {onlyAsks ? (
        <p className="muted small" data-testid="talk-only-asks">
          {onlyAsksText(turn)}
        </p>
      ) : (
        <BmoAnswer
          answer={answer}
          model={turn.model}
          provider={turn.provider}
          {...chips}
          body={answer.shown.length > 0 ? <ul className="bmo-statements">{answer.shown.map((s) => statement(s))}</ul> : <p className="muted small">No statement with a valid citation.</p>}
        />
      )}
      {asked && asked.questions.length > 0 ? (
        <ol className="talk-questions" aria-label="BMO's questions">
          {asked.questions.map((q) => (
            <TalkQuestion
              // Another question under the same number, after a new start, is another card: what was typed is not an answer to it.
              key={`${q.n} ${q.text}`}
              q={q}
              at={`${turn.n}.${q.n}`}
              of={asked.questions.length}
              reply={turn.replies?.[q.n]}
              readOnly={readOnly}
              why={q.why && <Cites why={q.why} turn={turn} chips={chips} />}
              qid={`${uid}-${q.n}-q`}
              use={<TalkUse q={q} reply={turn.replies?.[q.n]} round={round} at={`${turn.n}.${q.n}`} qid={`${uid}-${q.n}-q`} uses={uses} />}
              save={(value) => reply(q.n, value)}
              saved={moveOn}
              say={say}
              typing={(text) => typing(q, text)}
            />
          ))}
        </ol>
      ) : (
        <p className="muted small">BMO asked no question this time.</p>
      )}
      {left && (
        <p className="muted small" data-testid="talk-left-out">
          {left}
        </p>
      )}
      {asked && asked.heldBack.length > 0 && (
        <details className="small" data-testid="talk-held">
          <summary>{heldText(asked.heldBack.length)}</summary>
          <ul>
            {asked.heldBack.map((q) => (
              <li key={q.n}>{q.text}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
