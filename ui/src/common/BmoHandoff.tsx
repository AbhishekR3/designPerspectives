/**
 * BMO through the person's own agent or chat app (Wave 25a): the steps after a handoff preview. "Write the files" writes the
 * previewed prompt (the hash must still match), the one line and the prompt can be copied, and "Read the answer" reads
 * result.json (or the pasted answer) and checks it as a direct answer is checked. dp calls no model and sends nothing.
 */

import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import type { BmoRequest } from "../hooks/useBmo";
import type { BmoPreview, BmoRunResult, FieldError, HandoffOffer } from "../types";
import { CopyButton } from "./CopyButton";
import { errorMessage } from "./notify";

interface Failure {
  detail: string;
  errors: FieldError[];
  pasteBack: string | null;
  stale: boolean;
}

const failureOf = (e: unknown): Failure => {
  const data = e instanceof ApiError ? e.data : null;
  return {
    detail: errorMessage(e),
    errors: Array.isArray(data?.errors) ? (data!.errors as FieldError[]) : [],
    pasteBack: typeof data?.pasteBack === "string" ? data.pasteBack : null,
    stale: e instanceof ApiError && e.status === 409 && data?.stale === true,
  };
};

/** The body of a handoff call: the selectors of the preview, without the preview's `route`. */
export const handoffBody = (request: BmoRequest): BmoRequest => {
  const { route: _route, ...rest } = request;
  return rest;
};

export function BmoHandoffSteps({
  request,
  preview,
  onResult,
  onPreviewAgain,
  idPrefix = "bmo",
}: {
  request: BmoRequest;
  preview: BmoPreview;
  onResult(r: BmoRunResult): void;
  onPreviewAgain(): void;
  idPrefix?: string;
}) {
  const [offer, setOffer] = useState<HandoffOffer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState<"write" | "read" | null>(null);
  const t = (s: string) => (idPrefix === "bmo" ? `bmo-${s}` : `${idPrefix}-${s}`);
  // A new preview (another choice, another question): the files written before were for the old one.
  useEffect(() => {
    setOffer(null);
    setFailure(null);
    setPasted("");
  }, [preview.hash]);

  const write = async () => {
    setBusy("write");
    setFailure(null);
    try {
      setOffer(await api.bmoHandoff({ ...handoffBody(request), hash: preview.hash }));
    } catch (e) {
      setOffer(null);
      setFailure(failureOf(e));
    } finally {
      setBusy(null);
    }
  };
  const read = async () => {
    setBusy("read");
    setFailure(null);
    try {
      onResult(await api.bmoHandoffResult({ ...handoffBody(request), ...(pasted.trim() ? { reply: pasted } : {}) }));
    } catch (e) {
      setFailure(failureOf(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="bmo-handoff" data-testid={t("handoff")}>
      <div className="row wrap">
        <button className={offer ? undefined : "primary"} onClick={() => void write()} disabled={busy !== null} aria-busy={busy === "write"} data-autofocus data-testid={t("handoff-write")}>
          {offer || failure?.stale ? "Write the files again" : "Write the files"}
        </button>
      </div>
      {offer && (
        <div className="handoff-offer" data-testid={t("handoff-offer")}>
          <p className="small">
            The files are in <code data-testid={t("handoff-folder")}>{offer.folder}</code>. About {offer.estTokens.toLocaleString()} tokens. Give your agent this one line:
          </p>
          <div className="row wrap">
            <code className="handoff-line" data-testid={t("handoff-line")}>
              {offer.instruction}
            </code>
            <CopyButton text={offer.instruction} label="Copy the one line" testId={t("copy-line")} />
            <CopyButton text={offer.prompt} label="Copy the prompt" testId={t("copy-prompt")} />
          </div>
          <div className="row wrap">
            <button className="primary" onClick={() => void read()} disabled={busy !== null} aria-busy={busy === "read"} data-testid={t("handoff-read")}>
              Read the answer
            </button>
          </div>
          <details>
            <summary>or paste the answer here</summary>
            <label className="field">
              <span className="muted small">Paste what your agent or chat app wrote, then press Read the answer.</span>
              <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} data-testid={t("paste")} />
            </label>
            <button onClick={() => void read()} disabled={busy !== null || !pasted.trim()} data-testid={t("paste-check")}>
              Check
            </button>
          </details>
        </div>
      )}
      {failure && (
        <div data-testid={t("handoff-problems")}>
          <p className="error-text" role="alert" data-testid={t("handoff-problem-detail")}>
            {failure.detail}
          </p>
          {failure.errors.length > 0 && (
            <ul className="bmo-errors">
              {failure.errors.map((e, i) => (
                <li key={i}>
                  {e.pointer && <code>{e.pointer}</code>} {e.message}
                </li>
              ))}
            </ul>
          )}
          {failure.stale && (
            <p className="muted small">
              The model or the code changed since the preview.{" "}
              <button className="ghost small" onClick={onPreviewAgain} data-testid={t("handoff-preview-again")}>
                Show the preview again
              </button>
            </p>
          )}
          {failure.pasteBack && <CopyButton text={failure.pasteBack} label="Copy these errors back to your agent" testId={t("copy-errors")} />}
        </div>
      )}
    </div>
  );
}
