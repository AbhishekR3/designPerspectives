/** The size of a request against the model's context window, before a run (Wave 14a): the words the BMO sheet and the chat share. */

import { useId, type ReactNode } from "react";
import type { BmoPreview, BmoWindowSource } from "../types";

export const WINDOW_SOURCE: Record<BmoWindowSource, string> = {
  typed: "set in the BMO settings",
  reported: "reported by Ollama",
  table: "from dP's table of known models",
};

const n = (v: number): string => v.toLocaleString("en-US");

/** The server refuses this prompt for its size, so nothing offers to send or write it. */
export const isTooLarge = (p: BmoPreview): boolean => p.tooLarge !== null;

function duration(seconds: number): string {
  const [v, unit] = seconds >= 60 && seconds % 60 === 0 ? [seconds / 60, "minute"] : [seconds, "second"];
  return `${n(v)} ${unit}${v === 1 ? "" : "s"}`;
}

interface Props {
  preview: BmoPreview;
  /** May this person type a window in the BMO settings (`bmo.settings`)? Unknown: the hint is shown. */
  canAdmin?: boolean;
  /** The prompt is written for the person's own agent or chat app, not sent. */
  handoff?: boolean;
  testId: string;
  /** The id of the "too large" message, for the disabled button's `aria-describedby`. */
  overId?: string;
  /** Said after the size: hidden values, the estimated cost. */
  children?: ReactNode;
}

export function RequestSize({ preview, canAdmin = true, handoff, testId, overId, children }: Props) {
  const ownId = useId();
  const { limits, estTokens, maxInputTokens } = preview;
  const keep = preview.destination.keepAliveSeconds;
  return (
    <div className="small request-size" data-testid={testId}>
      <p>
        {limits
          ? `About ${n(estTokens)} of ${n(limits.inputTokens)} tokens · window ${n(limits.window.tokens)} (${WINDOW_SOURCE[limits.window.source]}), ${n(limits.replyTokens)} kept for the reply.`
          : `About ${n(estTokens)} tokens · limit not set.${maxInputTokens ? ` A run takes at most ${n(maxInputTokens)} (the budget in the BMO settings plus room for the fixed text and the model).` : ""}`}
        {children}
      </p>
      {!limits && canAdmin && <p className="muted">You can type the context window of {handoff ? "your own agent or chat app" : "the model"} in the BMO settings.</p>}
      {keep !== undefined && <p className="muted">{keep === 0 ? "The model is unloaded at once after the run." : `The model stays loaded for ${duration(keep)} after the run.`}</p>}
      {isTooLarge(preview) && (
        <p className="error-text" role="alert" id={overId ?? ownId} data-testid={`${testId}-over`}>
          Too large: it will not be {handoff ? "written" : "sent"}. {preview.tooLarge}
        </p>
      )}
    </div>
  );
}
