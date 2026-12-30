/** The chat's preview card (what will be sent, before it is sent) and the result of a fixed command. */

import { Fragment, useId, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { foundBy, lineRange, searchText } from "../../../src/shared/foundWords";
import type { BmoRequest } from "../hooks/useBmo";
import type { BmoCommandChip, BmoCommandLine, BmoCommandResult, BmoPreview, BmoRunResult, BmoSendAsIs } from "../types";
import { useAttachmentOpener } from "./Attachments";
import { chipAction, chipTitle, type ChipHandlers } from "./BmoAnswer";
import { BmoHandoffSteps, type KeptReplies } from "./BmoHandoff";
import { BmoLocalFilePick } from "./BmoLocalFile";
import { BuiltFor, ClaudeNote, CommandShown, destinationText, kb, MaskedValues, PreviewMeta, type AskAgainWith } from "./BmoSheet";
import { plural } from "./plural";
import { noRepeat } from "./bmoTurnsText";
import { STORED_ONE_BY_ONE } from "./maskedText";
import { splitReason } from "./importPartsText";
import { isTooLarge, RequestSize } from "./RequestSize";

interface LineGroup {
  head: string | null;
  lines: { line: BmoCommandLine; at: number }[];
  /** What is said of the lines, such as what a search left out. */
  notes: { line: BmoCommandLine; at: number }[];
}

/** The lines of a result under their headings; those before the first heading come first, without one. Each keeps its place in the whole. */
function underHeads(all: readonly BmoCommandLine[]): LineGroup[] {
  const out: LineGroup[] = [{ head: null, lines: [], notes: [] }];
  for (const [at, line] of all.entries()) {
    if (line.head) out.push({ head: line.text, lines: [], notes: [] });
    else if (line.note) out[out.length - 1]!.notes.push({ line, at });
    else out[out.length - 1]!.lines.push({ line, at });
  }
  return out.filter((g) => g.head !== null || g.lines.length);
}

/** What a chip is called where its label alone does not say what it opens: `orders.ts:12` is one of several files of that name. */
function chipName({ label, target }: BmoCommandChip): string | undefined {
  const at = target.to === "file" && target.from ? ` at line ${target.from}` : "";
  if (target.to === "file") return label === target.path ? `Open ${label}${at}` : `${label}, open ${target.path}${at}`;
  if (target.to === "attachment") return `${label}, open the attached file`;
  return undefined;
}

/** A fixed command's result: its lines with chips that lead to the objects. It is computed, so it carries no BMO label. */
export function CommandResult({ result, handlers }: { result: BmoCommandResult; handlers: ChipHandlers }) {
  const id = useId();
  const opener = useAttachmentOpener();
  const all: ChipHandlers = { onOpenAttachment: (a) => void opener.open(a), ...handlers };
  return (
    <div className="bmo-command" data-testid="bmo-command-result" data-command={result.command} data-found={result.found}>
      {result.searchedInstead && (
        <p className="small" data-testid="bmo-searched-instead">
          Searched; no LLM is on.
        </p>
      )}
      {underHeads(result.lines).map((group, g) => (
        <Fragment key={g}>
          {group.head !== null && (
            <h3 className="bmo-command-head" id={`${id}-${g}`} data-testid="bmo-command-head">
              {group.head}
            </h3>
          )}
          {group.lines.length > 0 && (
            <ul className="bmo-command-lines" aria-labelledby={group.head === null ? undefined : `${id}-${g}`}>
              {group.lines.map(({ line: l, at }) => {
                const go = l.chip ? chipAction(l.chip.target, all) : null;
                return (
                  <li key={at} data-testid={`bmo-command-line-${at}`}>
                    <span>{l.text}</span>
                    {l.chip &&
                      (go ? (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="chip bmo-cite"
                            onClick={go}
                            title={chipTitle(l.chip.target)}
                            aria-label={chipName(l.chip)}
                            data-testid="bmo-command-chip"
                            data-cite-to={l.chip.target.to}
                          >
                            {l.chip.label}
                          </button>
                        </>
                      ) : (
                        <span className="bmo-cite plain"> {l.chip.label}</span>
                      ))}
                  </li>
                );
              })}
            </ul>
          )}
          {group.notes.map(({ line: l, at }) => (
            <p key={at} className="small" data-testid={`bmo-command-line-${at}`}>
              {l.text}
            </p>
          ))}
        </Fragment>
      ))}
      <p className="muted small" data-testid="bmo-computed-note">
        computed by dp, no LLM
      </p>
      {/* Outside the chat's log, which reads out everything that is put into it. */}
      {opener.dialog && createPortal(opener.dialog, document.body)}
    </div>
  );
}

export function PreviewCard({
  preview,
  overId,
  canAdmin,
  onSend,
  onDiscard,
  onReveal,
  onSendAsIs,
  localPick,
  onPickLocal,
  handoff,
  title,
  headingRef,
  askAgain,
  split,
  onPlanRest,
}: {
  preview: BmoPreview;
  overId: string;
  canAdmin: boolean;
  onSend(): void;
  onDiscard(): void;
  onReveal(id: string): void;
  onSendAsIs(choice: BmoSendAsIs | undefined): void;
  localPick: string | null;
  onPickLocal(path: string | null): void;
  /** Your own agent or chat app: the handoff steps replace Send. */
  handoff?: { request: BmoRequest; onResult(r: BmoRunResult): void; onPreviewAgain(): void; kept?: RefObject<KeptReplies> };
  /** A stored turn: what it is called. Focus goes to this heading, never to Send. */
  title?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  askAgain?: AskAgainWith;
  /** A split would help this question: plan its turns. */
  split?: { onPlan(): void };
  /** A turn of a split whose waiting parts can be planned again: offered when this prompt is too large. */
  onPlanRest?(): void;
}) {
  const where = destinationText(preview) || "a test backend";
  const ask = preview.ask;
  const bytes = preview.files.reduce((n, f) => n + f.bytes, 0);
  const hint = split ? preview.split : undefined;
  const needed = hint?.level === "needed";
  const over = isTooLarge(preview);
  const reason = hint && splitReason(hint);
  const viewed = preview.scope.diagram ? `“${preview.scope.diagram.title}”` : "you are viewing";
  const onePart = (preview.turn?.part?.of ?? 1) > 1;
  // A part's answer, and the parts' combination, have to be stored for the turns after them.
  const storedTurn = preview.turn && preview.turn.kind !== "ask";
  return (
    <div
      className="bmo-chat-card"
      data-testid="bmo-chat-preview"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onDiscard();
      }}
    >
      {title && (
        <h3 ref={headingRef} tabIndex={-1} className="bmo-turns-heading" data-testid="bmo-turns-preview-title">
          {title}
        </h3>
      )}
      <BuiltFor preview={preview} />
      <p className="bmo-chat-card-title">
        <strong>{handoff ? "Ready to write" : "Ready to send"}</strong> <span className="muted small">to {where}</span>
      </p>
      {/* At the top: the card is long, and the plan comes before anything else in it. */}
      {needed && (
        <div className="bmo-turns-needed">
          <p className="small" data-testid="bmo-turns-needed">
            {reason}. Plan the turns: each one is shown before it is sent.
          </p>
          <button type="button" className="primary" onClick={split!.onPlan} onKeyDown={noRepeat} data-testid="bmo-turns-plan-turns">
            Plan the turns
          </button>
        </div>
      )}
      <CommandShown preview={preview} />
      <ClaudeNote preview={preview} />
      <PreviewMeta preview={preview} askAgain={askAgain} />
      {ask && ask.objects.length > 0 && (
        <div className="bmo-chat-chips" data-testid="bmo-chat-preview-objects">
          <span className="muted small">With the details of</span>
          {ask.objects.map((o) => (
            <button key={o.id} className="chip bmo-ref" onClick={() => onReveal(o.id)} data-testid={`bmo-chat-preview-object-${o.id}`}>
              {o.name}
            </button>
          ))}
        </div>
      )}
      {ask?.context === "diagram" && (
        <p className="small" data-testid="bmo-chat-preview-context">
          No object referred to: {onePart ? `only this part's boxes of the diagram ${viewed} are sent.` : `the diagram ${viewed} is sent.`}
        </p>
      )}
      {ask?.context === "overview" && (
        <p className="small" data-testid="bmo-chat-preview-context">
          No object referred to: a short overview of the model (its systems and containers) is sent.
        </p>
      )}
      {!preview.builtFor && <BmoLocalFilePick files={preview.pickableLocalFiles ?? []} picked={localPick} read={preview.localFile} onPick={onPickLocal} />}
      {ask && ask.history.given > 0 && <p className="small muted">{plural(ask.history.sent, "earlier message")} sent for context.</p>}
      {preview.search && (
        <p className="small" data-testid="bmo-chat-preview-search">
          {searchText(preview.search)}
        </p>
      )}
      {preview.files.length > 0 ? (
        <details className="small" data-testid="bmo-chat-preview-files">
          <summary>
            {plural(preview.files.length, "file excerpt")} ({kb(bytes)}), values that looked secret hidden
          </summary>
          <ul className="bmo-chat-files">
            {preview.files.map((f) => (
              <li key={`${f.path}:${f.first ?? 1}`}>
                <code>{f.path}</code>{" "}
                <span className="muted">
                  {[lineRange(f) && `lines ${lineRange(f)}`, kb(f.bytes), foundBy(f)].filter(Boolean).join(", ")}
                  {f.redactions ? `, ${plural(f.redactions, "value")} hidden` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="small muted">No file excerpts.</p>
      )}
      {ask && ask.trimmed.length > 0 && (
        <ul className="small muted bmo-chat-trimmed" data-testid="bmo-chat-trimmed">
          {ask.trimmed.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      <MaskedValues preview={preview} onChange={onSendAsIs} noAll={storedTurn ? STORED_ONE_BY_ONE : undefined} />
      <RequestSize preview={preview} canAdmin={canAdmin} handoff={!!handoff} testId="bmo-chat-size" overId={overId}>
        {preview.estCost && ` Estimated cost about ${preview.estCost.total.toFixed(4)} for the input.`}
      </RequestSize>
      <details className="bmo-prompt small" data-testid="bmo-chat-prompt">
        <summary>Show the full prompt</summary>
        <pre className="bmo-text">{preview.system}</pre>
        <pre className="bmo-text" data-testid="bmo-chat-prompt-user">
          {preview.user}
        </pre>
      </details>
      {hint?.level === "offered" && (
        <p className="small" data-testid="bmo-turns-offered">
          {reason}.{" "}
          <button type="button" className="small" onClick={split!.onPlan} data-testid="bmo-turns-split">
            Split into turns
          </button>
        </p>
      )}
      {/* With an own agent the steps follow, and this row holds no way on. */}
      <div className={`row wrap${handoff ? "" : " bmo-chat-actions"}`}>
        <button onClick={onDiscard} data-testid="bmo-chat-discard">
          Discard
        </button>
        {over && onPlanRest && (
          <button type="button" className="small" onClick={onPlanRest} onKeyDown={noRepeat} data-testid="bmo-turns-card-plan-rest">
            Plan the rest again
          </button>
        )}
        {!handoff && !(needed && over) && (
          <button
            className={needed ? undefined : "primary"}
            onClick={over ? undefined : onSend}
            onKeyDown={noRepeat}
            aria-disabled={over || undefined}
            aria-describedby={over ? overId : undefined}
            data-testid="bmo-chat-send"
          >
            {needed ? "Send in one turn anyway" : "Send"}
          </button>
        )}
      </div>
      {handoff && !(needed && over) && (
        <BmoHandoffSteps
          request={handoff.request}
          preview={preview}
          onResult={handoff.onResult}
          onPreviewAgain={handoff.onPreviewAgain}
          idPrefix="bmo-chat"
          overId={overId}
          kept={handoff.kept}
          main={!needed}
        />
      )}
    </div>
  );
}
