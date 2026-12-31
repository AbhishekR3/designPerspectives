/**
 * One sheet for every BMO run (COD-02): 1. what would be sent and where, 2. running (can be cancelled), 3. the result.
 * Everything BMO or a file says is shown as plain text. When LLM use is off or BMO is not open to this person, the sheet
 * says why instead (and points to the handoff for the tasks that have one).
 */

import { useId, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal } from "../panels/formParts";
import { keyCodeLabel } from "../panels/keyCodeText";
import { BmoLocalFilePick } from "./BmoLocalFile";
import { useBmoRun, useBmoStatus, type BmoRequest } from "../hooks/useBmo";
import {
  NEEDS_LLM,
  type BmoMaskedItem,
  type ImportChoice,
  type KeyCodeEntry,
  type KeyCodeProposal,
  type BmoPickableLocalFile,
  type BmoPickableThread,
  type BmoPreview,
  type BmoRunResult,
  type BmoSendAsIs,
  type BmoStatus,
  type BmoSummaryMade,
  BMO_CONVERSATION_LIMITS,
  type BmoCallPart,
  type BmoLeftOut,
  type BmoTalkAsked,
  type Permission,
} from "../types";
import { BmoAnswer } from "./BmoAnswer";
import { CallAnswers, CallFolderWarning, CallIntro, CallTooLarge, type CallAnswer } from "./BmoCall";
import { answersAtRisk, CALL_CHANGED_PREVIEW, callOffers, isCallRefusal, loseAnswers, partKey, pieceName, type CallAsked } from "./bmoCallText";
import { BmoCardsResult } from "./BmoCards";
import { askedAt, BmoReviewResult, type AskedAt, type ReviewTools } from "./BmoReview";
import { MarkdownInline } from "./Markdown";
import { BmoHandoffSteps, type KeptReplies } from "./BmoHandoff";
import { BmoProposal } from "./BmoProposal";
import { noRepeat } from "./bmoTurnsText";
import { importByAgent, inParts, lostText, splitReason } from "./importPartsText";
import { onPage } from "./digestsText";
import { PreviewWait } from "./PreviewWait";
import { isTooLarge, RequestSize } from "./RequestSize";
import { ALWAYS_HIDDEN_TEXT, alwaysHidden, choiceAfter, itemText, STORED_ONE_BY_ONE } from "./maskedText";
import { llmMode } from "./bmoConnect";
import { ConnectedLlm, ConnectLlm } from "./ConnectLlm";
import { CopyButton } from "./CopyButton";
import { plainPermissions } from "./permissionText";
import { plural } from "./plural";
import { ANSWER_GOES, countsText, leaveQuestion } from "./bmoReviewText";
import { blockRows } from "./bmoBlocksText";
import { Icon } from "./icons";
import { Visibility } from "./Visibility";
import { CLAUDE_ADDS, CLAUDE_GOES } from "../../../src/shared/claudeWords";
import { foundBy, lineRange, searchText } from "../../../src/shared/foundWords";
import { builtFor } from "../../../src/shared/hidingWords";
import { NO_SUMMARY_AS_IS, SUMMARY_FROM, SUMMARY_KEPT } from "../../../src/shared/digestWords";
import { confirmDialog } from "./dialogs";
import { objectName } from "./objectName";
import { confirmScope, unsavedIn } from "./unsavedRegistry";
import { fromHash } from "../hooks/useNavigation";
import { peopleLink } from "../pages/PeoplePage";
import { EmptyNote } from "./Empty";

export const kb = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

interface Props {
  title: string;
  request: BmoRequest;
  /** What the person may do in this project (`state.permissions`). */
  permissions: readonly Permission[];
  onClose(): void;
  /** For a task that has a handoff: said when BMO cannot run it for this person. */
  handoffNote?: ReactNode;
  /** Extra buttons beside Copy on a text result. */
  textActions?(text: string, close: () => void): ReactNode;
  /** A draft was made ("Open the draft"). */
  onOpenDraft?(draftId: string): void;
  /** A proposed decision was added ("Open decisions"). */
  onOpenDecisions?(): void;
  /** A run succeeded (the caller reloads what the result changed). */
  /** `at`: the version the request was made in, with `reviewTools`. */
  onDone?(result: BmoRunResult, at?: AskedAt): void;
  /** A chip of a cited answer: show an object, open a file at the cited lines, open a decision. The sheet closes first. */
  onReveal?(id: string): void;
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  onOpenDecision?(id: string): void;
  onOpenComment?(id: string): void;
  onOpenSticky?(diagram: string, id: string): void;
  onOpenDoc?(id: string, heading: string): void;
  /** Pin a verified key-code proposal to the sheet's element; absent when the person cannot change it. Resolves true when it was saved. */
  onPinKeyCode?(elementId: string, entry: KeyCodeEntry): Promise<boolean>;
  /** An import in one request that a split would help (Wave 33b): plan its parts. */
  onSplit?(route: "direct" | "handoff"): void;
  /** The route the person chose for the parts of an import, in place of the one set up on this machine. */
  route?: "direct" | "handoff";
  /** A part of an import: what the preview is called. The keyboard goes to this heading, never to Send. */
  heading?: string;
  /** A part's answer: what an end of a proposed relationship is called. */
  endName?(id: string): string;
  /** More to offer under a refusal. */
  refusedActions?(detail: string): ReactNode;
  /** No preview: dp refused to build it. Called once for each refusal. */
  onRefused?(): void;
  /** An answer for the questions of the guided import: to the first of them. The sheet closes first. */
  onGoTo?(section: string, page: string): void;
  /** The person took the other way to an LLM, and the page has steps of its own for it (the guided import): the page draws again. */
  onRerouted?(): void;
  /** For the tasks whose answer is rows (a review, proposed stars): what a row can be kept with. */
  reviewTools?: ReviewTools;
  /** The summary of a digest (digest-summary): the text, whether dp keeps it, and what a person can do with it. The answer it is made of stands below. */
  summaryResult?(made: BmoSummaryMade): ReactNode;
}

export function BmoSheet({
  title,
  request,
  permissions,
  onClose,
  handoffNote,
  textActions,
  onOpenDraft,
  onOpenDecisions,
  onDone,
  onReveal,
  onOpenFile,
  onOpenDecision,
  onOpenComment,
  onOpenSticky,
  onOpenDoc,
  onPinKeyCode,
  onSplit,
  route,
  heading,
  endName,
  refusedActions,
  onRefused,
  onGoTo,
  onRerouted,
  reviewTools,
  summaryResult,
}: Props) {
  const { status, error: statusError } = useBmoStatus();
  // Wave 25a: how this sheet reaches an LLM. "connect": none is chosen on this machine yet (the Connect an LLM card first).
  const [, chose] = useState(0);
  // Without `bmo.run` no way to an LLM is theirs: connecting one, or their own agent, would be refused too.
  const mode = !status ? null : !permissions.includes("bmo.run") ? "blocked" : route && status.enabled ? route : llmMode(status);
  const blocked = status && (mode === "off" || mode === "blocked") ? status.canRun.reason || status.routeReady.reason || "BMO is not available." : null;
  const handoff = mode === "handoff";
  // Threads the person picked in the preview: the preview is built again with them, so its hash covers them.
  const [picked, setPicked] = useState<string[]>([]);
  // Hidden values the person chose to send as they are (the hash covers the choice, so the preview is built again).
  const [asIs, setAsIs] = useState<BmoSendAsIs | undefined>(undefined);
  const seen = useRef(new Map<string, BmoPickableThread>());
  // The one file on this computer picked for this run (covered by the hash); nothing keeps it after the sheet closes.
  const [localPick, setLocalPick] = useState<string | null>(null);
  const seenLocal = useRef(new Map<string, BmoPickableLocalFile>());
  /** Another way to the LLM: what was let through for one is not let through for the other. The new preview comes by itself. */
  const rerouted = () => {
    setAsIs(undefined);
    setLocalPick(null);
    chose((n) => n + 1);
  };
  // "Send this call to BMO" (Wave 29): what of the call is asked about, and the answers given to its pieces. Nothing is stored.
  const aboutCall = request.call !== undefined;
  const [callPart, setCallPart] = useState<BmoCallPart | undefined>(request.callPart);
  const [callAnswers, setCallAnswers] = useState<CallAnswer[]>([]);
  // A read of the hand-off answer outlives the piece it was started on: what is shown now is asked here, not in its closure.
  const shownPart = useRef(callPart);
  shownPart.current = callPart;
  const folderId = useId();
  const sent = useMemo<BmoRequest>(
    () => ({
      ...request,
      ...(callPart ? { callPart } : {}),
      ...(picked.length ? { threads: picked } : {}),
      ...(localPick ? { localFile: localPick } : {}),
      ...(handoff ? { route: "handoff" as const } : {}),
      ...(asIs ? { sendAsIs: asIs } : {}),
    }),
    [request, callPart, picked, localPick, handoff, asIs],
  );
  const keptReplies = useRef<KeptReplies>(new Map());
  // A row of a review can have a text that is being written: closing the sheet would lose it.
  const atRisk = answersAtRisk(callAnswers.map((a) => a.part));
  const mayClose = () => (atRisk ? confirmDialog({ ...loseAnswers(), danger: true, startOnCancel: true }) : confirmScope("dialog"));
  const close = () => void mayClose().then((ok) => ok && onClose());
  /** Nothing keeps an answer in rows when no review is started: a chip would throw it away. Any other text answer has no rows, and its chip just goes. */
  const mayLeave = (to: string) => {
    if (atRisk) return confirmDialog({ ...loseAnswers(to), danger: true, startOnCancel: true });
    if (!(rows?.review || rows?.ratings) || reviewTools?.kept) return mayClose();
    return unsavedIn("dialog") ? confirmScope("dialog", ANSWER_GOES) : confirmDialog(leaveQuestion(to));
  };
  /** A chip or a link of the answer: it leaves the sheet, so it asks as closing does. `to`: where it goes, in words. */
  const leave = (to: string, go: () => void) =>
    void mayLeave(to).then((ok) => {
      if (!ok) return;
      onClose();
      go();
    });
  /** The version the request was made in: as the sheet opened, and again with each preview. */
  const [at, setAt] = useState(() => reviewTools && askedAt(reviewTools.state));
  const [result, setResult] = useState<BmoRunResult | null>(null);
  const { phase: runPhase, send, cancel, previewAgain } = useBmoRun(sent, !!status && (mode === "direct" || mode === "handoff"));
  // Showing the preview again starts without a "send as it is" choice (the hash covers it, and the items may have changed).
  const againClear = () => {
    setResult(null);
    setAsIs(undefined);
    previewAgain();
  };
  // A handoff answer is shown through the same result view as a direct one.
  const phase = useMemo(() => (result ? ({ name: "done", result } as const) : runPhase), [result, runPhase]);
  // Where the answer comes from: a run goes where its preview said (the hash covers it).
  const provider = useRef<string | null>(null);
  if (phase.name === "preview" || phase.name === "running") provider.current = phase.preview.destination.provider;
  if (phase.name === "preview" || phase.name === "running") for (const t of phase.preview.pickableThreads ?? []) seen.current.set(t.id, t);
  if (phase.name === "preview" || phase.name === "running") for (const f of phase.preview.pickableLocalFiles ?? []) seenLocal.current.set(f.path, f);
  const askCall = (part: BmoCallPart | undefined) => {
    setResult(null);
    setAsIs(undefined);
    setCallPart(part);
  };
  const keepAnswer = (part: CallAsked, r: BmoRunResult, from: string | null) => {
    if (r.output !== "text") return;
    const made: CallAnswer = { part, answer: r.answer, text: r.text, model: r.model ?? null, provider: from };
    const at = (x: CallAsked) => (typeof x === "object" ? x.of * 100 + x.n : 0);
    setCallAnswers((all) => [...all.filter((x) => partKey(x.part) !== partKey(part)), made].sort((x, y) => at(x.part) - at(y.part)));
  };
  // What the answer on screen is about. A direct run: the piece on screen as it ran, because no other can be chosen while it goes on.
  const answeredPart = useRef<CallAsked>(callPart);
  if (runPhase.name === "running") answeredPart.current = callPart;
  useEffect(() => {
    if (aboutCall && runPhase.name === "done") keepAnswer(answeredPart.current, runPhase.result, provider.current);
  }, [aboutCall, runPhase]);
  // A hand-off answer belongs to what the read asked for, whatever is on screen when it arrives; it is shown only if that still is.
  const readBack = (r: BmoRunResult, asked: BmoRequest) => {
    if (!aboutCall) return setResult(r);
    keepAnswer(asked.callPart, r, "handoff");
    if (partKey(asked.callPart) !== partKey(shownPart.current)) return;
    answeredPart.current = asked.callPart;
    setResult(r);
  };
  const callPreview = phase.name === "preview" || phase.name === "running" ? phase.preview.call : undefined;
  const callFolder = callPreview?.folder ?? null;
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const refusedRef = useRef(onRefused);
  refusedRef.current = onRefused;
  useEffect(() => {
    if (phase.name === "refused") refusedRef.current?.();
  }, [phase]);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const reported = useRef<BmoRunResult | null>(null);
  useEffect(() => {
    if (phase.name === "done" && reported.current !== phase.result) {
      reported.current = phase.result;
      doneRef.current?.(phase.result, at);
    }
  }, [phase, at]);

  // The preview arrives after the dialog opened, and takes the focused Close button away with it; Send and the run go away too.
  // The focus goes to the dialog, not to Send: a held or repeated Enter must never send a prompt that nobody has read (COD-03).
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) actions.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
  }, [phase]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previewHash = phase.name === "preview" && !phase.cancelled ? phase.preview.hash : null;
  const toolsRef = useRef(reviewTools);
  toolsRef.current = reviewTools;
  useEffect(() => {
    if (!previewHash) return;
    headingRef.current?.focus();
    if (toolsRef.current) setAt(askedAt(toolsRef.current.state));
  }, [previewHash]);
  const hint = onSplit && (phase.name === "preview" || phase.name === "running") ? phase.preview.split : undefined;
  const needed = hint?.level === "needed";
  const over = phase.name === "preview" && isTooLarge(phase.preview);
  // What it leaves out has to be said also where no split is offered. (One that is too large is not sent, and its preview says why.)
  const lost = !hint && !over && (phase.name === "preview" || phase.name === "running") ? lostText(phase.preview) : null;
  const split = () => onSplit!(handoff ? "handoff" : "direct");
  // The guided import says what is wrong once, in plain words where it has them, and asks again: there is no agent here to paste errors to.
  const plain = !!request.into;
  const problem = phase.name === "failed" && plain ? phase.problem : null;
  const noDigest = phase.name === "refused" && phase.detail.includes(SUMMARY_FROM);
  const errors = phase.name !== "failed" || problem ? [] : phase.errors.slice(plain ? 1 : 0);
  // What the person's own agent wrote and dp did not keep is still theirs: the steps stay, with the reply in its box.
  const notKept = phase.name === "done" && phase.result.output === "import-part" && phase.result.conversation?.stored === false;
  const steps = handoff && runPhase.name === "preview" && (phase.name === "preview" || notKept) && !(needed && over);
  // The result has the way on (its draft, the decision, the first suggestion): that is the main button then, not Close.
  const wayOn =
    phase.name === "done" &&
    ((phase.result.output === "import-file" && !!onOpenDraft) ||
      (phase.result.output === "decision" && !!onOpenDecisions) ||
      (phase.result.output === "import-cards" && phase.result.stored && !!phase.result.first && !!onGoTo));

  // An answer that is rows says that it is there; the region is in the dialog before its text.
  const rows = phase.name === "done" && reviewTools && phase.result.output === "text" ? phase.result : null;
  const summary = phase.name === "done" && phase.result.output === "text" ? phase.result.summary : undefined;
  const answered = rows?.review
    ? `BMO answered: ${countsText(rows.review.rows)}.`
    : rows?.ratings
      ? `BMO answered: ${plural(rows.ratings.rows.length, "characteristic")}.`
      : summary
        ? `BMO answered. ${summary.notKept === undefined ? SUMMARY_KEPT : plainPermissions(summary.notKept)}`
        : aboutCall && phase.name === "done" && phase.result.output === "text"
          ? `BMO answered${typeof answeredPart.current === "object" ? ` ${pieceName(answeredPart.current).toLowerCase()}` : ""}.`
          : "";

  // One set for the answer on screen and for those to other pieces.
  const chips = {
    onReveal: onReveal && ((id: string) => leave((reviewTools && objectName(reviewTools.state, id)) ?? id, () => onReveal(id))),
    onOpenFile: onOpenFile && ((path: string, lines?: { from: number; to: number }) => leave(path, () => onOpenFile(path, lines))),
    onOpenDecision: onOpenDecision && ((id: string) => leave(`decision ${id}`, () => onOpenDecision(id))),
    onOpenComment: onOpenComment && ((id: string) => leave("the comment", () => onOpenComment(id))),
    onOpenSticky: onOpenSticky && ((d: string, id: string) => leave("the sticky note", () => onOpenSticky(d, id))),
    onOpenDoc: onOpenDoc && ((id: string, h: string) => leave("the help", () => onOpenDoc(id, h))),
  };
  // Cancel and a plain Close ask only when answers would go with them.
  const closeButton = atRisk ? close : onClose;

  return (
    <Modal title={title} onClose={onClose} guard={mayClose} wide testId="bmo-sheet">
      <p className="visually-hidden" role="status" data-testid="bmo-review-said">
        {answered}
      </p>
      {!status && !statusError && <p className="muted">Checking BMO…</p>}
      {statusError && <p className="error-text">Could not read the BMO status: {statusError}</p>}
      {status && blocked && <Explainer status={status} reason={blocked} permissions={permissions} handoffNote={handoffNote} />}
      {status && !blocked && !route && phase.name !== "running" && phase.name !== "done" && (
        <ConnectedLlm
          status={status}
          makesImport={status.tasks.find((t) => t.id === request.task)?.output === "import-file"}
          onChange={() => {
            // The sheet forgets what was let through for the other route, whatever the page does besides.
            rerouted();
            onRerouted?.();
          }}
        />
      )}
      {status && mode === "connect" && (
        <div data-testid="bmo-explainer">
          <ConnectLlm status={status} reason={status.canRun.reason ?? status.routeReady.reason} onReady={() => chose((n) => n + 1)} onNotNow={onClose} />
          {handoffNote && (
            <p className="small" data-testid="bmo-handoff-note">
              {handoffNote}
            </p>
          )}
        </div>
      )}
      {status && !blocked && mode !== "connect" && phase.name === "loading" && (
        <PreviewWait className="muted" testId="bmo-preview-loading">
          Building the prompt…
        </PreviewWait>
      )}
      {status && !blocked && mode !== "connect" && phase.name === "refused" && (
        <>
          {/* It comes while the focus is on Close, in the place of the preview that was asked for. */}
          <div role="alert">
            <Explainer
              status={status}
              reason={importByAgent(phase.detail) ?? (noDigest ? onPage(phase.detail) : request.turn !== undefined && request.task !== "ask" ? inParts(phase.detail) : phase.detail)}
              permissions={permissions}
              handoffNote={handoffNote}
              noSettings={noDigest || (aboutCall && isCallRefusal(phase.detail))}
            />
          </div>
          {refusedActions?.(phase.detail)}
          {/* Your own agent has no preview of a whole import that could offer the split. */}
          {onSplit && handoff && (
            <button type="button" onClick={split} data-testid="bmo-split">
              Split into parts
            </button>
          )}
          {asIs && (
            <button onClick={() => setAsIs(undefined)} data-testid="bmo-clear-as-is">
              Clear the choice and preview again
            </button>
          )}
          {localPick && (
            <button onClick={() => setLocalPick(null)} data-testid="bmo-local-clear">
              Do not use the picked file, and preview again
            </button>
          )}
        </>
      )}
      {aboutCall && status && !blocked && mode !== "connect" && <CallIntro part={callPart} answered={callAnswers} busy={phase.name === "running"} onPiece={askCall} />}
      {status && !blocked && (phase.name === "preview" || phase.name === "running") && (
        <>
          {(heading || typeof callPart === "object") && (
            <h3 ref={headingRef} tabIndex={-1} className="bmo-turns-heading" data-testid="bmo-part-heading">
              {typeof callPart === "object" ? pieceName(callPart) : heading}
            </h3>
          )}
          {/* At the top: the preview is long, and the split comes before anything else in it. */}
          {needed && (
            <div className="bmo-turns-needed" data-testid="bmo-split-needed">
              <p>{splitReason(hint)}. Split it into parts: each one is shown before it is sent.</p>
              <button type="button" className="primary" onClick={split} onKeyDown={noRepeat} data-testid="bmo-split">
                Split into parts
              </button>
            </div>
          )}
          {aboutCall && <CallTooLarge offers={callOffers(phase.preview.call, callPart, over)} onAsk={askCall} />}
          {lost && (
            <p className="warn-note small" id="bmo-lost" data-testid="bmo-lost">
              {lost}
            </p>
          )}
          <PreviewView
            status={status}
            preview={phase.preview}
            cancelled={phase.name === "preview" && phase.cancelled}
            handoff={handoff}
            onSendAsIs={setAsIs}
            noAll={
              request.into
                ? "You can leave them hidden. dP keeps BMO's answer in the project, so what goes as it is has to be ticked one by one."
                : request.turn !== undefined
                  ? STORED_ONE_BY_ONE
                  : undefined
            }
            noChoice={request.task === "digest-summary" ? NO_SUMMARY_AS_IS : undefined}
          />
          {hint?.level === "offered" && (
            <p className="small" data-testid="bmo-split-offered">
              {splitReason(hint)}.{" "}
              <button type="button" className="small" onClick={split} onKeyDown={noRepeat} data-testid="bmo-split">
                Split into parts
              </button>
            </p>
          )}
        </>
      )}
      {status && !blocked && phase.name === "preview" && seen.current.size > 0 && <PickThreads threads={[...seen.current.values()]} picked={picked} onToggle={togglePick} />}
      {status && !blocked && phase.name === "preview" && (seenLocal.current.size > 0 || phase.preview.localFile) && (
        <>
          {/* Not for a person whose role leaves something out: the server refuses it. */}
          {!phase.preview.builtFor && <BmoLocalFilePick files={[...seenLocal.current.values()]} picked={localPick} read={phase.preview.localFile} onPick={setLocalPick} />}
          {localPick && request.into && (
            <p className="warn-note small" data-testid="bmo-local-shown">
              BMO's suggestions from this file are shown to everyone who can open this project.
            </p>
          )}
        </>
      )}
      {phase.name === "running" && (
        <p role="status" className="bmo-running" data-testid="bmo-running">
          <span className="spinner" aria-hidden="true" /> BMO is working. You can cancel; nothing is changed until the answer is checked.
        </p>
      )}
      {phase.name === "done" && typeof answeredPart.current === "object" && <h3 data-testid="bmo-call-piece-heading">{pieceName(answeredPart.current)}</h3>}
      {phase.name === "done" && (
        <ResultView
          result={phase.result}
          provider={provider.current}
          endName={endName}
          onClose={onClose}
          textActions={aboutCall ? undefined : textActions}
          onOpenDraft={onOpenDraft}
          onOpenDecisions={onOpenDecisions}
          {...chips}
          onGoTo={onGoTo && ((section, page) => leave("the question", () => onGoTo(section, page)))}
          into={request.into}
          reviewTools={reviewTools}
          at={at}
          summaryResult={summaryResult}
          onPin={onPinKeyCode && request.element ? (entry) => onPinKeyCode(request.element!, entry) : undefined}
        />
      )}
      {phase.name === "failed" && (
        <div data-testid="bmo-failed">
          <p className="error-text" role="alert" data-testid="bmo-failed-detail">
            {problem ?? phase.detail}
          </p>
          {errors.length > 0 && (
            <ul className="bmo-errors" data-testid="bmo-errors">
              {errors.map((e, i) => (
                <li key={i}>
                  {e.pointer && <code>{e.pointer}</code>} {e.message}
                </li>
              ))}
            </ul>
          )}
          {phase.stale && !phase.atPreview && (
            <p className="muted small">{aboutCall ? CALL_CHANGED_PREVIEW : "The model or the code changed since the preview. Look at the preview again before sending."}</p>
          )}
        </div>
      )}

      {aboutCall && (
        <CallAnswers
          // Not the answer that is shown just above.
          answers={callAnswers.filter((a) => !(phase.name === "done" && partKey(a.part) === partKey(answeredPart.current)))}
          handlers={chips}
        />
      )}
      {phase.name === "preview" && !over && callFolder && <CallFolderWarning folder={callFolder} command={!handoff && !!phase.preview.destination.command} id={folderId} />}

      {steps && (
        <BmoHandoffSteps
          key={JSON.stringify(callPart ?? null)}
          request={sent}
          preview={runPhase.preview}
          onResult={readBack}
          onPreviewAgain={againClear}
          overId="bmo-too-large"
          warnId={callFolder ? folderId : undefined}
          kept={keptReplies}
          main={!needed && !over}
        />
      )}

      <div className="modal-actions" ref={actions}>
        {phase.name === "preview" && status && !blocked && (
          <>
            <button onClick={closeButton} data-testid="bmo-cancel">
              Cancel
            </button>
            {!handoff && !(needed && over) && (
              <button
                className={needed || lost || over ? undefined : "primary"}
                onClick={() => (over ? undefined : void send(phase.preview))}
                onKeyDown={noRepeat}
                aria-disabled={over || undefined}
                aria-describedby={over ? "bmo-too-large" : lost ? "bmo-lost" : callFolder ? folderId : undefined}
                data-testid="bmo-send"
              >
                {needed ? "Send in one request anyway" : lost ? "Send it anyway" : "Send to BMO"}
              </button>
            )}
          </>
        )}
        {phase.name === "running" && (
          <button onClick={cancel} data-testid="bmo-cancel-run">
            Cancel the run
          </button>
        )}
        {phase.name === "failed" && (
          <>
            {phase.pasteBack && !plain && <CopyButton text={phase.pasteBack} label="Copy these errors back to BMO" testId="bmo-copy-errors" />}
            {phase.stale && (
              <button
                // No preview for these pieces: the call is cut differently now, so it starts from the whole call.
                onClick={() => (phase.atPreview && typeof callPart === "object" ? askCall(undefined) : againClear())}
                data-testid="bmo-preview-again"
              >
                Show the preview again
              </button>
            )}
            {plain && !phase.stale && (
              <button className="primary" onClick={againClear} data-testid="bmo-ask-again">
                Ask again
              </button>
            )}
            <button className={plain && !phase.stale ? undefined : "primary"} onClick={closeButton} data-testid="bmo-close">
              Close
            </button>
          </>
        )}
        {(phase.name === "done" || phase.name === "loading" || phase.name === "refused" || blocked || mode === "connect" || statusError) && phase.name !== "failed" && (
          <button className={phase.name === "done" && !steps && !wayOn ? "primary" : undefined} onClick={close} data-testid="bmo-close">
            Close
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Why BMO cannot run, and who can change it: the person's role (it lacks `bmo.run`, given on the Roles tab), or the BMO settings. */
export function Explainer({
  status,
  reason,
  permissions,
  handoffNote,
  noSettings = false,
}: {
  status: BmoStatus;
  reason: string;
  permissions: readonly Permission[];
  handoffNote?: ReactNode;
  /** The reason says what to do, and no setting of BMO would change it. */
  noSettings?: boolean;
}) {
  const needsLlm = reason.startsWith(NEEDS_LLM);
  return (
    <div data-testid="bmo-explainer">
      <p>
        <strong>{needsLlm ? NEEDS_LLM.replace(/\.$/, "") : "BMO cannot run this here."}</strong>
      </p>
      <p data-testid="bmo-explainer-reason">{needsLlm ? reason.slice(NEEDS_LLM.length).trim() : reason}</p>
      {!permissions.includes("bmo.run") ? (
        permissions.includes("people.manage") ? (
          <p className="small">
            You can change this on the{" "}
            <a href={peopleLink("roles", fromHash().project)} data-testid="bmo-roles-link">
              Roles tab of People and permissions
            </a>
            .
          </p>
        ) : (
          <p className="small muted">Someone who manages people in this project can change this on the Roles tab of People and permissions.</p>
        )
      ) : noSettings ? null : status.canAdmin ? (
        <p className="small">
          {needsLlm ? "" : "You can change this in the "}
          <a href="#/settings/credentials" data-testid="bmo-settings-link">
            {needsLlm ? "Connect one" : "BMO settings"}
          </a>
          {needsLlm ? " in the BMO settings." : "."}
        </p>
      ) : (
        <p className="small muted">Someone who may change BMO&apos;s settings can {needsLlm ? "connect one" : "change this"} there.</p>
      )}
      {handoffNote && (
        <p className="small" data-testid="bmo-handoff-note">
          {handoffNote}
        </p>
      )}
    </div>
  );
}

/** Comment threads BMO does not read by itself (their author cannot edit here): each can be included; the preview is then built again. */
function PickThreads({ threads, picked, onToggle }: { threads: BmoPickableThread[]; picked: string[]; onToggle(id: string): void }) {
  return (
    <div className="bmo-pick-threads" data-testid="bmo-pick-threads">
      <h4>
        Comments not included <span className="muted">{threads.length}</span>
      </h4>
      <p className="muted small">Tick a thread to send it too. The preview is then built again, and you confirm the new one.</p>
      <ul>
        {threads.map((t) => (
          <li key={t.id}>
            <label className="check">
              <input type="checkbox" checked={picked.includes(t.id)} onChange={() => onToggle(t.id)} aria-label={`Include this thread: ${t.text}`} data-testid={`bmo-pick-thread-${t.id}`} />
              <span>
                <strong>{t.author}</strong>{" "}
                <span className="muted small">
                  {t.kind}, {t.status}
                </span>{" "}
                {t.text}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PreviewView({
  status,
  preview,
  cancelled,
  handoff,
  onSendAsIs,
  noAll,
  noChoice,
}: {
  status: BmoStatus;
  preview: BmoPreview;
  cancelled: boolean;
  handoff: boolean;
  onSendAsIs(choice: BmoSendAsIs | undefined): void;
  noAll?: string;
  noChoice?: string;
}) {
  const d = preview.destination;
  const where = destinationText(preview) || "a test backend";
  return (
    <div className="bmo-preview" data-testid="bmo-preview">
      <BuiltFor preview={preview} />
      {cancelled && (
        <p className="muted small" role="status" data-testid="bmo-cancelled">
          Cancelled. Nothing was changed.
        </p>
      )}
      {preview.review && (
        <p data-testid="bmo-preview-review">
          {preview.task === "propose-ratings" ? "Asks for stars for " : "Asks about "}
          {plural(preview.review.asked, preview.task === "propose-ratings" ? "characteristic" : preview.task === "check-decisions" ? "decision" : "problem")}{" "}
          {preview.task === "propose-ratings" ? "of" : "in"} <strong>{preview.review.name}</strong>.
        </p>
      )}
      <h4>Where it goes</h4>
      <p data-testid="bmo-destination">{where}</p>
      <CommandShown preview={preview} />
      <ClaudeNote preview={preview} />
      <PreviewMeta preview={preview} />
      {d.provider !== "handoff" && status.backend === "direct" && d.host && (
        <p className="muted small" data-testid="bmo-direct-note">
          dP sends the prompt and the listed file excerpts to {d.host}
          {d.provider === "ollama" || (d.provider === "openai-compatible" && status.credential === null) ? "" : " with your key"}.
        </p>
      )}
      <h4>
        Files that will be sent <span className="muted">{preview.files.length}</span>
      </h4>
      {preview.search && (
        <p className="small" data-testid="bmo-search">
          {searchText(preview.search)}
        </p>
      )}
      {preview.files.length === 0 ? (
        <EmptyNote testId="bmo-no-files">{preview.call ? "No file excerpts: the model text, the call and the question." : "No file excerpts: only the model text and the question."}</EmptyNote>
      ) : (
        <div className="table-wrap">
          <table className="home-table" data-testid="bmo-files">
            <thead>
              <tr>
                <th>File</th>
                <th>Size</th>
                <th>Lines</th>
                <th>Hidden values</th>
              </tr>
            </thead>
            <tbody>
              {preview.files.map((f) => (
                <tr key={`${f.path}:${f.first ?? 1}`} data-testid={`bmo-file-${f.path}${f.first === undefined ? "" : `:${f.first}`}`}>
                  <td>
                    <code>{f.path}</code>
                    {(lineRange(f) || f.found) && <div className="muted small">{[lineRange(f) && `lines ${lineRange(f)}`, foundBy(f)].filter(Boolean).join(", ")}</div>}
                  </td>
                  <td className="nowrap">{kb(f.bytes)}</td>
                  <td className="nowrap">{f.lines}</td>
                  <td>{f.redactions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <MaskedValues preview={preview} onChange={onSendAsIs} noAll={noAll} noChoice={noChoice} />
      <RequestSize preview={preview} canAdmin={status.canAdmin} handoff={handoff} testId="bmo-size" overId="bmo-too-large">
        {" "}
        {preview.redactions} value{preview.redactions === 1 ? "" : "s"} hidden in the prompt.
        {preview.estCost && ` Estimated cost about ${preview.estCost.total.toFixed(4)} for the input, from the prices in the settings.`}
      </RequestSize>
      <details className="bmo-prompt" data-testid="bmo-prompt">
        <summary>Show the full prompt</summary>
        <h4>Instructions</h4>
        <pre className="bmo-text" data-testid="bmo-prompt-system">
          {preview.system}
        </pre>
        <h4>Request and data</h4>
        <pre className="bmo-text" data-testid="bmo-prompt-user">
          {preview.user}
        </pre>
      </details>
    </div>
  );
}

/** The rows BMO proposed for key code: BMO's reason as plain text; only a verified row can be pinned, an unverified one says why not. */
function KeyCodeProposals({ proposals, onPin }: { proposals: KeyCodeProposal[]; onPin?(entry: KeyCodeEntry): Promise<boolean> }) {
  const [pinned, setPinned] = useState<Set<number>>(new Set());
  // One pin at a time: each sends the element's whole key code, so a second click before the reload would drop the first.
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const pinnedRef = useRef<HTMLSpanElement>(null);
  const [focusAfter, setFocusAfter] = useState<number | null>(null);
  // The Pin button goes away when it works: focus moves to the "Pinned" text (a live status).
  useEffect(() => {
    if (focusAfter !== null) {
      pinnedRef.current?.focus();
      setFocusAfter(null);
    }
  }, [focusAfter]);
  const pin = async (i: number, entry: KeyCodeEntry) => {
    if (!onPin || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      if (await onPin(entry)) {
        setPinned((s) => new Set(s).add(i));
        setFocusAfter(i);
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  if (proposals.length === 0) return null;
  return (
    <div data-testid="bmo-proposals">
      <h4 className="small">Proposed key code</h4>
      <ul className="key-code-list" aria-label="Proposed key code">
        {proposals.map((p, i) => (
          <li key={i} className="key-code-row" data-testid="bmo-proposal" data-verified={p.verified}>
            <div className="key-code-main">
              <code className="key-code-text">{keyCodeLabel(p.entry)}</code>
              {p.verified && onPin && !pinned.has(i) && (
                <button type="button" className="ghost tiny" aria-label={`Pin ${keyCodeLabel(p.entry)}`} disabled={busy} onClick={() => void pin(i, p.entry)} data-testid="bmo-proposal-pin">
                  Pin
                </button>
              )}
              {pinned.has(i) && (
                <span className="small" role="status" tabIndex={-1} ref={focusAfter === i ? pinnedRef : undefined} data-testid="bmo-proposal-pinned">
                  Pinned
                </span>
              )}
            </div>
            {/* BMO's reason, as its statements are shown: inline Markdown with links off (a URL never becomes a link, COD-10). */}
            <p className="small">
              <MarkdownInline text={p.why} links={false} />
            </p>
            {!p.verified && (
              <p className="small key-code-warn" data-testid="bmo-proposal-problem">
                Not verified, so it cannot be pinned{p.problem ? `: ${p.problem}` : "."}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What BMO says each import with several matches means (resolve-imports): shown only, each row checked by dp. */
function ImportChoices({ imports, onOpenFile }: { imports: ImportChoice[]; onOpenFile?(path: string, lines?: { from: number; to: number }): void }) {
  if (imports.length === 0) return null;
  const link = (text: string, path: string, lines?: { from: number; to: number }) =>
    onOpenFile ? (
      <button type="button" className="link" onClick={() => onOpenFile(path, lines)}>
        {text}
      </button>
    ) : (
      <code>{text}</code>
    );
  return (
    <div className="bmo-imports" data-testid="bmo-imports">
      <h4 className="small">Which file is meant</h4>
      <ul className="key-code-list" aria-label="Which file each import means">
        {imports.map((r, i) => (
          <li key={i} className="key-code-row" data-testid="bmo-import-row" data-verified={r.verified}>
            <div className="key-code-main">
              {link(`${r.file}:${r.line}`, r.file, { from: r.line, to: r.line })}
              <code className="key-code-text">{r.spec}</code>
              {r.target && (
                <>
                  <span aria-hidden="true">→</span>
                  <span className="sr-only">means</span>
                  {link(r.target, r.target)}
                </>
              )}
            </div>
            <p className="small">
              <MarkdownInline text={r.why} links={false} />
            </p>
            {!r.verified && <p className="small key-code-warn">Not verified{r.problem ? `: ${r.problem}` : "."}</p>}
          </li>
        ))}
      </ul>
      <p className="muted small">This is only shown: dP draws no line from it and saves nothing.</p>
    </div>
  );
}

const focusHere = (el: HTMLElement | null) => el?.focus();

/** A round of a talk whose answer dp does not keep: why, and BMO's questions, to read here. */
function NotStoredQuestions({ asked, reason }: { asked: BmoTalkAsked; reason: string }) {
  return (
    <div data-testid="bmo-talk-not-stored">
      <p className="warn-note" tabIndex={-1} ref={focusHere}>
        This answer is not stored, so it cannot be answered in the talk: {reason}
      </p>
      {asked.questions.length > 0 && (
        <>
          <h3>BMO's questions</h3>
          <ol>
            {asked.questions.map((q) => (
              <li key={q.n}>
                <p>{q.text}</p>
                {q.options && q.options.length > 0 && <p className="small">Options: {q.options.join(" · ")}</p>}
                {q.why && <p className="small muted">Why BMO asks: {q.why.text}</p>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function ResultView({
  result,
  provider,
  endName,
  onClose,
  textActions,
  onOpenDraft,
  onOpenDecisions,
  onReveal,
  onOpenFile,
  onOpenDecision,
  onOpenComment,
  onOpenSticky,
  onOpenDoc,
  onPin,
  onGoTo,
  into,
  reviewTools,
  at,
  summaryResult,
}: {
  result: BmoRunResult;
  summaryResult?(made: BmoSummaryMade): ReactNode;
  reviewTools?: ReviewTools;
  at?: AskedAt;
  /** Where it was asked; the result names the model only. */
  provider: string | null;
  onGoTo?(section: string, page: string): void;
  into?: "cards";
  endName?(id: string): string;
  onPin?(entry: KeyCodeEntry): Promise<boolean>;
  onOpenComment?(id: string): void;
  onOpenSticky?(diagram: string, id: string): void;
  onOpenDoc?(id: string, heading: string): void;
  onReveal?(id: string): void;
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  onOpenDecision?(id: string): void;
  onClose(): void;
  textActions?(text: string, close: () => void): ReactNode;
  onOpenDraft?(draftId: string): void;
  onOpenDecisions?(): void;
}) {
  const usage = result.usage
    ? [result.usage.inputTokens && `${result.usage.inputTokens.toLocaleString()} tokens in`, result.usage.outputTokens && `${result.usage.outputTokens.toLocaleString()} out`]
        .filter(Boolean)
        .join(", ")
    : "";
  return (
    <div data-testid="bmo-result">
      {result.pasteNotes?.map((n, i) => (
        <p key={i} className="muted small" data-testid="bmo-paste-note">
          {n}
        </p>
      ))}
      {result.output === "text" && reviewTools && at && (result.review || result.ratings) && (
        <>
          <BmoReviewResult result={result} provider={provider} handlers={{ onReveal, onOpenFile, onOpenDecision, onOpenComment, onOpenSticky, onOpenDoc }} tools={reviewTools} at={at} />
          <CopyButton text={result.text} testId="bmo-copy" />
        </>
      )}
      {result.output === "text" && !(reviewTools && (result.review || result.ratings)) && (
        <>
          {result.summary && summaryResult && (
            <>
              {summaryResult(result.summary)}
              <h3>BMO's answer, sentence by sentence</h3>
            </>
          )}
          <BmoAnswer
            answer={result.answer}
            model={result.model}
            provider={provider}
            onReveal={onReveal}
            onOpenFile={onOpenFile}
            onOpenDecision={onOpenDecision}
            onOpenComment={onOpenComment}
            onOpenSticky={onOpenSticky}
            onOpenDoc={onOpenDoc}
          />
          {result.asked && result.conversation?.stored === false && <NotStoredQuestions asked={result.asked} reason={result.conversation.reason} />}
          <div className="row wrap">
            <CopyButton text={result.text} testId="bmo-copy" />
            {textActions?.(result.text, onClose)}
          </div>
          {result.proposals && <KeyCodeProposals proposals={result.proposals} onPin={onPin} />}
          {result.imports && <ImportChoices imports={result.imports} onOpenFile={onOpenFile} />}
        </>
      )}
      {result.output === "import-file" && (
        <>
          <p data-testid="bmo-draft-made">BMO made a draft. Nothing is in the main model until you review the draft and apply it.</p>
          <p className="small muted">
            {result.report.created.length} created · {result.report.updated.length} updated · {result.report.kept.length} kept as you had them · {result.report.notInImport.length} not in this import
            {result.warnings.length > 0 && ` · ${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"}`}
          </p>
          {onOpenDraft && (
            <button
              className="primary"
              onClick={() => {
                onClose();
                onOpenDraft(result.draftId);
              }}
              data-testid="bmo-open-draft"
            >
              Open the draft
            </button>
          )}
        </>
      )}
      {result.output === "import-cards" && (
        // Takes the keyboard from the Send button that went away, so what came of it is read.
        <div tabIndex={-1} ref={focusHere} data-testid="bmo-cards-made">
          <BmoCardsResult made={result} modelName={endName} onGoTo={onGoTo} main />
        </div>
      )}
      {result.output === "import-part" && (
        <div data-testid="bmo-part-result">
          {/* Takes the keyboard from the Send button that went away, so what came of it is read. */}
          {result.conversation?.stored === false ? (
            <p className="warn-note" tabIndex={-1} ref={focusHere} data-testid="bmo-part-not-stored">
              This answer is not stored, so it cannot {into ? "be added to the questions" : "go into a draft"}: {result.conversation.reason}
            </p>
          ) : (
            <p tabIndex={-1} ref={focusHere} data-testid="bmo-part-kept">
              {into
                ? "The answer to this part is kept. Nothing is added to the questions yet: do that when you have asked the parts you want."
                : "The answer to this part is kept. No draft is made yet: make it from the parts on the Import page."}
            </p>
          )}
          {/* The card has not read this answer yet, so its own objects name the ends first. */}
          <BmoProposal proposal={result.proposal} nameOf={(id) => result.proposal.objects.find((o) => o.id === id)?.name ?? endName?.(id) ?? id} />
        </div>
      )}
      {result.output === "decision" && (
        <>
          <p data-testid="bmo-decision-made">
            BMO added the decision “{result.decision.title}” ({result.decision.id}) as proposed, in this draft.
          </p>
          {onOpenDecisions && (
            <button
              className="primary"
              onClick={() => {
                onClose();
                onOpenDecisions();
              }}
              data-testid="bmo-open-decisions"
            >
              Open decisions
            </button>
          )}
        </>
      )}
      {(usage || result.model) && (
        <p className="muted small" data-testid="bmo-usage">
          {[result.model, usage].filter(Boolean).join(" · ")}
          {result.estCost && ` · about ${result.estCost.total.toFixed(4)}`}
        </p>
      )}
    </div>
  );
}

/** Where a prompt goes, in words: a handoff goes nowhere by dp; the command backend is a program dp runs here. */
export function destinationText(preview: BmoPreview): string {
  const d = preview.destination;
  if (d.provider === "handoff") return "Your own agent or chat app · nothing is sent by dP";
  if (d.command) return `Your own agent program, run by dP · ${d.model ?? "the command"}`;
  if (d.provider === "claude-code") return ["Claude Code on this computer", d.model].filter(Boolean).join(" · ");
  return [d.provider, d.model, d.host].filter(Boolean).join(" · ");
}

/** What Claude Code does with the prompt and puts beside it, which the prompt below does not show. */
export function ClaudeNote({ preview }: { preview: BmoPreview }) {
  if (preview.destination.provider !== "claude-code") return null;
  return (
    <p className="muted small" data-testid="bmo-claude-note">
      The prompt goes to {CLAUDE_GOES} {CLAUDE_ADDS}
    </p>
  );
}

/** One argument as it reads on a command line: quoted when it holds a space or a quote (it is passed as it is: no shell). */
const argText = (a: string) => (/[\s"'\\]/.test(a) ? JSON.stringify(a) : a);

/** The command backend's program and arguments, exactly as dp runs them, and its timeout (the hash covers both). */
export function CommandShown({ preview }: { preview: BmoPreview }) {
  const c = preview.destination.command;
  if (!c) return null;
  return (
    <div className="bmo-preview-command" data-testid="bmo-preview-command">
      <p>
        <code>{c.argv.map(argText).join(" ")}</code>
      </p>
      <p className="muted small">dP runs this program on the machine dP runs on, with the prompt below on its standard input; no shell. It is stopped after {c.timeoutSeconds} s.</p>
    </div>
  );
}

const itemKey = (i: BmoMaskedItem) => [i.file, i.line, i.key ?? "", i.kind].join("\u0000");

/**
 * Wave 25a (COD-03): the values hidden in the prompt, each by where it is and its kind, never the value, with a choice to send
 * one or all as they are. A choice changes the prompt, so the preview is built again (its hash covers the choice).
 */
export function MaskedValues({
  preview,
  onChange,
  noAll,
  noChoice,
}: {
  preview: BmoPreview;
  onChange(choice: BmoSendAsIs | undefined): void;
  /** Why "send all" is not offered here. */
  noAll?: string;
  /** Why no value can be sent as it is: each is listed, with nothing to tick. */
  noChoice?: string;
}) {
  const masked = preview.masked ?? [];
  const sentAsIs = preview.sentAsIs ?? [];
  const notMasked = preview.notMasked ?? [];
  if (!masked.length && !sentAsIs.length && !notMasked.length && !preview.notSecretProblem) return null;
  const all = preview.sendAsIs === "all";
  const chosen = new Set(sentAsIs.map(itemKey));
  // With "all", what is still masked is what stays hidden. A row stays where it is when it is ticked.
  const rows = [...masked, ...sentAsIs].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || itemKey(a).localeCompare(itemKey(b)));
  const fixed = (i: BmoMaskedItem) => noChoice !== undefined || alwaysHidden(i.file);
  const choosable = rows.some((i) => !fixed(i));
  const someNever = rows.some((i) => alwaysHidden(i.file));
  return (
    <div className="bmo-masked" data-testid="bmo-masked">
      <h4 data-testid="bmo-masked-title">Hidden values ({masked.length})</h4>
      {rows.length > 0 && (
        <>
          <p className="muted small">Each is hidden in the prompt. The values are never listed here.{choosable ? " Tick one to send it as it is; the preview is then built again." : ""}</p>
          {noChoice !== undefined && (
            <p className="muted small" data-testid="bmo-no-choice">
              {noChoice}
            </p>
          )}
          {choosable && noAll && (
            <p className="muted small" data-testid="bmo-turns-no-all">
              {noAll}
            </p>
          )}
          {choosable && !noAll && (
            <label className="check">
              <input type="checkbox" checked={all} onChange={(e) => onChange(e.target.checked ? "all" : undefined)} data-testid="bmo-send-all-as-is" />
              Send all as they are{someNever ? " (those always hidden stay hidden)" : ""}
            </label>
          )}
          <ul>
            {rows.map((i) => (
              <li key={itemKey(i)} data-testid="bmo-masked-item">
                {fixed(i) ? (
                  <>
                    <code>{itemText(i)}</code> {alwaysHidden(i.file) && <span className="muted small">{ALWAYS_HIDDEN_TEXT}</span>}
                  </>
                ) : (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={chosen.has(itemKey(i))}
                      disabled={all}
                      onChange={(e) => onChange(choiceAfter(preview.sendAsIs, i, e.target.checked))}
                      data-testid="bmo-send-as-is"
                      aria-label={`Send as it is: ${itemText(i)}`}
                    />
                    <span>
                      <code>{itemText(i)}</code>
                    </span>
                  </label>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {notMasked.length > 0 && (
        <div data-testid="bmo-not-masked">
          <h4>Not hidden (on the project&rsquo;s not-a-secret list) {notMasked.length}</h4>
          <ul className="small">
            {notMasked.map((i) => (
              <li key={itemKey(i)}>
                <code>{itemText(i)}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.notSecretProblem && (
        <p className="warn-note small" data-testid="bmo-not-secret-problem">
          The not-a-secret list was not applied: {preview.notSecretProblem}
        </p>
      )}
    </div>
  );
}

/** Asking the same question again with items that were left out for their size (Wave 33, the chat only). */
export interface AskAgainWith {
  /** The keys already asked for. */
  included: readonly string[];
  onInclude(key: string): void;
  /** A run or a plan goes on: it waits. */
  busy?: boolean;
}

/** "Ask again with <what> included": only for an item that was left out for its size. */
export function IncludeButton({ item, askAgain }: { item: BmoLeftOut; askAgain: AskAgainWith }) {
  const fullId = useId();
  const key = item.include;
  if (key === undefined || askAgain.included.includes(key)) return null;
  const full = askAgain.included.length >= BMO_CONVERSATION_LIMITS.include;
  return (
    <>
      <button
        type="button"
        className="ghost tiny bmo-include"
        aria-disabled={full || askAgain.busy || undefined}
        aria-describedby={full ? fullId : undefined}
        onClick={() => !full && !askAgain.busy && askAgain.onInclude(key)}
        data-testid="bmo-turns-include"
      >
        Ask again with {item.what} included
      </button>
      {full && (
        <span id={fullId} className="muted">
          {" "}
          At most {BMO_CONVERSATION_LIMITS.include} left-out items can be included.
        </span>
      )}
    </>
  );
}

export function LeftOutList({ leftOut, askAgain, testId = "bmo-left-out" }: { leftOut: readonly BmoLeftOut[]; askAgain?: AskAgainWith; testId?: string }) {
  if (!leftOut.length) return null;
  return (
    <details data-testid={testId}>
      <summary>Left out: {leftOut.length}</summary>
      <ul>
        {leftOut.map((l, i) => (
          <li key={i}>
            {l.what} — {l.reason}
            {askAgain && (
              <>
                {" "}
                <IncludeButton item={l} askAgain={askAgain} />
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The first line of a preview for a person whose role has a "Cannot see" list: the prompt is made of what they can see. */
export function BuiltFor({ preview }: { preview: BmoPreview }) {
  return preview.builtFor ? (
    <p className="small" data-testid="bmo-built-for">
      <Icon name="eyeOff" size={13} /> {builtFor(preview.builtFor)}
    </p>
  ) : null;
}

/** What built the prompt: the template, the diagram and lens it was built from, and what the context pack left out. Small, and shared with the chat. */
export function PreviewMeta({ preview, askAgain }: { preview: BmoPreview; askAgain?: AskAgainWith }) {
  const { diagram, lens } = preview.scope;
  const holds = useId();
  return (
    <div className="small muted bmo-preview-meta" data-testid="bmo-preview-meta">
      <p data-testid="bmo-template">
        Template <code>{preview.template}</code>
        {/* A round of a talk is made from the main model alone: no diagram and no lens to name. */}
        {preview.task !== "talk" && (
          <span data-testid="bmo-scope">
            {" · "}Diagram: {diagram ? `“${diagram.title}”` : "none"} · Lens: {lens ? lens.name : "none"}
          </span>
        )}
      </p>
      <p id={holds}>What the prompt holds</p>
      <ul className="bmo-holds" aria-labelledby={holds} data-testid="bmo-holds">
        {blockRows(preview.pack).map((b) => (
          <li key={b.name} data-testid={`bmo-holds-${b.name}`}>
            {b.words} <span title={plural(b.items, "item")}>({b.items})</span> {b.seen && <Visibility seen={b.seen} />}
          </li>
        ))}
      </ul>
      <LeftOutList leftOut={preview.pack.leftOut} askAgain={askAgain} />
    </div>
  );
}
