/**
 * One digest of the code (COD-13): the dialog that shows it, and the summaries that BMO writes of it. A summary waits, on this computer, until a person
 * who may change the main model accepts it (it is then a file of the project) or discards it. All of it is shown as text: a summary is what an LLM
 * wrote, so it is no Markdown and no link, and the Markdown of a digest opens nothing.
 */

import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import * as words from "../../../src/shared/digestWords";
import { noRepeat } from "../common/bmoTurnsText";
import { confirmDialog } from "../common/dialogs";
import * as text from "../common/digestsText";
import { Icon } from "../common/icons";
import { Markdown } from "../common/Markdown";
import { plainPermissions } from "../common/permissionText";
import { useDigest, type DigestApi } from "../hooks/useDigest";
import { Modal } from "../panels/formParts";
import { LLM_OFF, type AppState, type BmoStatus, type BmoSummaryMade, type DigestResponse, type DigestRow, type DigestState, type DigestSummaryText } from "../types";
import { NEEDS_LLM_BADGE } from "./importBadges";
import { canDecideSummary, needsText } from "./importPermissions";

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function StateWord({ state }: { state: DigestState }) {
  return (
    <span className={`import-digest-state ${state}`} data-testid="digest-state">
      <Icon name={text.STATE_ICON[state]} size={12} /> {words.STATE_LABEL[state]}
    </span>
  );
}

/** One digest with its text and its summaries. What stands here is of one answer, which can be newer than the list. */
export function DigestDialog({
  row,
  state,
  bmo,
  changes,
  onDecided,
  onAsk,
  onClose,
}: {
  row: DigestRow;
  state: AppState;
  bmo: BmoStatus | null;
  /** Another one when the sheet over this dialog changed the summary. */
  changes: number;
  onDecided(): void;
  /** Ask BMO for a summary. */
  onAsk(): void;
  onClose(): void;
}) {
  const digest = useDigest(row.id, changes, onDecided);
  const { got, error } = digest;
  const about = got && text.aboutText(got);
  return (
    <Modal title={`Digest of ${row.name}`} onClose={onClose} wide testId="digest-dialog">
      {/* The first stop of the keyboard, where the focus starts: from here the arrow keys scroll a long text. */}
      <div className="import-digest-text" tabIndex={0} role="region" aria-label={`Digest of ${row.name}`} aria-busy={!got && error === null}>
        {error !== null && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {!got && error === null && <p className="muted">{text.LOOKING}</p>}
        {got && (
          <>
            <div className="import-digest-about" data-testid="digest-about">
              <p>
                <StateWord state={got.state} />
              </p>
              {got.why && <p>{got.why}</p>}
              {about && <p className="muted small">{about}</p>}
              {text.cameWithProject(got) && <p className="muted small">{text.NOT_HERE_ONE}</p>}
              {got.markdown === null && !got.why && <p>{words.TEXT_NOT_MASKED}</p>}
            </div>
            <Summaries name={row.name} of={got} digestState={got.state} digest={digest} state={state} />
            {state.permissions.includes("bmo.run") && <AskBmo row={got} state={state} bmo={bmo} onAsk={onAsk} />}
            {got.markdown !== null && <Markdown text={got.markdown} links={false} data-testid="digest-markdown" />}
          </>
        )}
      </div>
      <div className="modal-actions">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

/** The way to ask BMO for a summary, or why there is none now. */
function AskBmo({ row, state, bmo, onAsk }: { row: DigestResponse; state: AppState; bmo: BmoStatus | null; onAsk(): void }) {
  const id = useId();
  const why = bmo && !bmo.enabled ? LLM_OFF : text.cannotAsk(row, state.model.ref !== "main");
  const notKept = state.can.import ? null : `${text.NOT_KEPT}${needsText(state, "import")}`;
  return (
    <div className="import-digest-about">
      <div className="row wrap">
        <button onClick={() => why === null && onAsk()} aria-disabled={why !== null || undefined} aria-describedby={id} data-testid="digest-summarise">
          {text.askLabel(row)}
        </button>
        <span className="pill-badge">{NEEDS_LLM_BADGE}</span>
      </div>
      <p className="muted small" id={id} data-testid="digest-summarise-hint">
        {why ?? text.askHint(notKept)}
      </p>
    </div>
  );
}

type Waiting = DigestSummaryText & {
  model: string | null;
  /** BMO has just answered with it: who asked, when and which model stand there already. */
  fresh?: true;
};

/** The summaries of a digest, and what a person who may can do with them. `after`: where the focus goes when a decision takes its button away; to what is there now when it was refused. */
function Summaries({
  name,
  of,
  digestState,
  digest,
  state,
  after,
}: {
  name: string;
  of: { accepted: DigestSummaryText | null; proposal: Waiting | null };
  digestState: DigestState;
  digest: DigestApi;
  state: AppState;
  after?: RefObject<HTMLElement | null>;
}) {
  const { accepted, proposal } = of;
  const { busy, decide, refused } = digest;
  const may = canDecideSummary(state);
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // Its buttons go with a summary. They never pass to another one: a second press must not decide about a text that nobody has read.
  useLayoutEffect(() => {
    if (!pressed.current || busy !== null) return;
    pressed.current = false;
    if (!document.activeElement || document.activeElement === document.body) ((refused === null && after?.current) || box.current)?.focus();
  }, [busy, refused, after]);
  const button = (what: "accept" | "discard" | "remove", label: string, hash: string, className?: string) => (
    <button
      className={className}
      onClick={() => {
        if (busy !== null) return;
        pressed.current = true;
        void decide(what, hash);
      }}
      onKeyDown={noRepeat}
      aria-busy={busy === what}
      aria-disabled={(busy !== null && busy !== what) || undefined}
      data-testid={`digest-summary-${what}`}
    >
      {label}
    </button>
  );
  const remove = async (hash: string) => {
    if (busy !== null) return;
    const yes = await confirmDialog({
      title: `Remove the summary of ${name}?`,
      message: "It is a file of the project, so it goes for everybody. BMO does not get it any more. You can ask BMO for another one.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!yes) return;
    pressed.current = true;
    void decide("remove", hash);
  };
  // Keys with their kind: an accepted summary would else be drawn into the place of the proposal it was, and get its button and the focus with it.
  return (
    <div className="import-summaries" ref={box} tabIndex={-1} role="group" aria-label={`Summary of ${name}`} data-testid="digest-summaries">
      <p className={digest.done ? "small" : "visually-hidden"} role="status" data-testid="digest-summary-said">
        {digest.done && text.DECIDED[digest.done]}
      </p>
      {refused !== null && (
        <p className="error-text" role="alert" data-testid="digest-summary-refused">
          {refused}
        </p>
      )}
      {accepted && (
        <OneSummary
          key={`accepted ${accepted.hash}`}
          title="Accepted summary"
          of={accepted}
          digestState={digestState}
          testId="digest-accepted"
          // While another one waits, that one is decided first.
          actions={
            may &&
            !proposal && (
              <button onClick={() => void remove(accepted.hash)} aria-busy={busy === "remove"} aria-disabled={(busy !== null && busy !== "remove") || undefined} data-testid="digest-summary-remove">
                Remove…
              </button>
            )
          }
        >
          <p className="muted small">{words.acceptedWords(accepted.by, accepted.at)}.</p>
        </OneSummary>
      )}
      {proposal && (
        <OneSummary
          key={`proposal ${proposal.hash}`}
          title="Summary that BMO wrote, not accepted yet"
          of={proposal}
          digestState={digestState}
          testId="digest-proposal"
          actions={
            may && (
              <>
                {button("accept", "Accept", proposal.hash, "primary")}
                {button("discard", "Discard", proposal.hash)}
              </>
            )
          }
        >
          {!proposal.fresh && <p className="muted small">{text.askedText(proposal, when(proposal.at))}</p>}
          <p className="small">
            {words.SUMMARY_KEPT}
            {accepted && ` ${text.REPLACES}`}
          </p>
          {!may && (
            <p className="muted small" data-testid="digest-summary-not-yours">
              {text.MAY_NOT_DECIDE}
              {needsText(state, "edit")}
            </p>
          )}
        </OneSummary>
      )}
    </div>
  );
}

function OneSummary({
  title,
  of,
  digestState,
  testId,
  actions,
  children,
}: {
  title: string;
  of: DigestSummaryText;
  digestState: DigestState;
  testId: string;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="import-digest-about" aria-label={title} data-testid={testId}>
      <div className="import-digest-name">
        <h3>{title}</h3>
        {text.isOldSummary(of, digestState) && (
          <span className="import-digest-state changed" data-testid="digest-summary-old">
            <Icon name={text.STATE_ICON.changed} size={12} /> {words.STATE_LABEL.changed}
          </span>
        )}
      </div>
      <p className="import-summary-text" data-testid="digest-summary-text">
        {of.text}
      </p>
      {children}
      {actions && <div className="row wrap">{actions}</div>}
    </section>
  );
}

/** In BMO's sheet, above the answer: the summary, whether dp keeps it, what to do with it, and the next part to ask about. */
export function SummaryAnswer({
  made,
  row,
  state,
  onDecided,
  next,
  onNext,
}: {
  made: BmoSummaryMade;
  row: DigestRow;
  state: AppState;
  onDecided(): void;
  /** The next part; null: none is left. Left out where dp keeps no answer of this person: there is nothing to go through then. */
  next?: { row: DigestRow; left: number } | null;
  onNext(row: DigestRow): void;
}) {
  const nextButton = useRef<HTMLButtonElement>(null);
  return (
    <div className="import-summaries" data-testid="digest-answer">
      {made.hash === undefined ? (
        <>
          {made.text && (
            <p className="import-summary-text" data-testid="digest-summary-text">
              {made.text}
            </p>
          )}
          <p className="warn-note" data-testid="digest-not-kept">
            {plainPermissions(made.notKept ?? "")}
          </p>
        </>
      ) : (
        <KeptAnswer made={{ text: made.text, hash: made.hash }} row={row} state={state} onDecided={onDecided} after={nextButton} />
      )}
      {next && (
        <div className="row wrap">
          <NextButton next={next.row} onNext={onNext} ref={nextButton} />
          <span className="muted small">{text.leftText(next.left)}</span>
        </div>
      )}
      {next === null && (
        <p className="muted small" data-testid="digest-none-left">
          {text.NONE_LEFT}
        </p>
      )}
    </div>
  );
}

export function NextButton({ next, onNext, ref }: { next: DigestRow; onNext(row: DigestRow): void; ref?: RefObject<HTMLButtonElement | null> }) {
  return (
    <button ref={ref} onClick={() => onNext(next)} onKeyDown={noRepeat} data-testid="digest-next">
      Next: {next.name}
    </button>
  );
}

function KeptAnswer({ made, row, state, onDecided, after }: { made: { text: string; hash: string }; row: DigestRow; state: AppState; onDecided(): void; after: RefObject<HTMLElement | null> }) {
  const digest = useDigest(row.id, 0, onDecided);
  const { got, busy, done, refused } = digest;
  // The person decides about the answer above. What is there now shows once that is done, or was refused because it is another one.
  const settled = busy === null && (done !== null || refused !== null) ? got : null;
  const of = settled ?? { accepted: got?.accepted ?? null, proposal: { text: made.text, hash: made.hash, by: null, at: "", outOfDate: false, model: null, fresh: true as const } };
  return <Summaries name={row.name} of={of} digestState={got?.state ?? row.state} digest={digest} state={state} after={after} />;
}
