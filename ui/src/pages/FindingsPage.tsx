/**
 * Findings (MOD-19): a page over the diagram with what dp found, in the version shown, that needs a look, and the
 * acknowledgements of it. The list itself is common/Findings.tsx; this page gives it the model's names and the moves.
 */

import { useEffect, useRef, useState } from "react";
import { FindingsList } from "../common/Findings";
import { emptyFields, findingsSummary } from "../common/findingsText";
import { Icon } from "../common/icons";
import { VisibleOnly } from "../common/Visibility";
import { dialogOpen } from "../panels/formParts";
import type { FindingsApi } from "../hooks/useFindings";
import type { ContractsApi } from "../hooks/useContracts";
import { isContractRule } from "../common/contractsText";
import { useFindingTargets } from "../hooks/useFindingTargets";
import { useReferenceNotes } from "../hooks/useReferenceNotes";
import type { AppState } from "../types";
import { isExport } from "../exportMode";

interface Props {
  state: AppState;
  findings: FindingsApi;
  contracts: ContractsApi;
  /** How to mark as checked what a finding is about; null when it is about nothing that can be marked. */
  mark(finding: string): (() => Promise<boolean>) | null;
  /** The finding a notice asked for. */
  show: { id: string; seq: number } | null;
  onShown(): void;
  can: boolean;
  onClose(): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  /** Open a code file for reading; absent in a static export. */
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  /** Open the Rules page, at a rule when named; absent in a static export. */
  onOpenRules?(rule?: string): void;
  /** Open the design reviews; absent in a static export. */
  onOpenReviews?(): void;
  /** Open a reference note; absent in a static export that holds none. */
  onOpenNote?(slug: string): void;
}

export function FindingsPage({ state, findings, contracts, mark, show, onShown, can, onClose, onReveal, onOpenDiagram, onOpenFile, onOpenRules, onOpenReviews, onOpenNote }: Props) {
  const { data, error, loading, reload } = findings;
  const heading = useRef<HTMLHeadingElement>(null);

  const root = useRef<HTMLDivElement>(null);

  // What a Reload found is said: the page may look the same as before, or change far from the button.
  const [asked, setAsked] = useState(false);
  const [checked, setChecked] = useState("");
  useEffect(() => {
    if (!asked || loading) return;
    setAsked(false);
    if (data && !error) setChecked(`Checked again: ${findingsSummary(data)}.`);
  }, [asked, loading, data, error]);

  // Escape closes the page. Taken on the way down: the app's own Escape (it clears the selection) marks the key as used, and
  // which of the two would hear it first changes with each redraw. Only for the page's own focus, so that what lies over the
  // page (a dialog, the chat) keeps its key, as the reason form does.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || dialogOpen()) return;
      const t = e.target instanceof Element ? e.target : null;
      const here = t === document.body || !!root.current?.contains(t) || !!t?.closest('[data-testid="findings-btn"]');
      if (!here || t?.closest(".finding-form")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const targets = useFindingTargets(state, onReveal, onOpenDiagram);
  const notes = useReferenceNotes();
  const empty = data ? emptyFields(data) : 0;

  return (
    <div ref={root} className="page" data-testid="findings-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="findings-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1 ref={heading} tabIndex={-1}>
          Findings
        </h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <VisibleOnly on={!!state.partial} />
        <div className="page-actions">
          <span className="muted small" data-testid="findings-count">
            {data ? findingsSummary(data) : ""}
          </span>
          {onOpenRules && (
            <button onClick={() => onOpenRules()} title="Rules: which checks run, how serious each one is, and their limits" data-testid="findings-rules">
              Rules
            </button>
          )}
          {onOpenReviews && (
            <button onClick={onOpenReviews} title="Design reviews: go through a list of problems to look for and answer each one" data-testid="findings-review">
              Review a design
            </button>
          )}
          {/* Not in a static export: nothing can be checked again there. */}
          {!isExport() && (
            <button
              onClick={() => {
                setChecked("");
                setAsked(true);
                reload();
                contracts.reload();
              }}
              aria-busy={loading}
              title="Check again: a change of the code does not show by itself"
              data-testid="findings-reload"
            >
              Reload
            </button>
          )}
        </div>
      </header>
      <div className="notes-body-wrap">
        <p className="visually-hidden" role="status" data-testid="findings-reloaded">
          {checked}
        </p>
        <p className="muted">What dp found in this version of the model that needs a look.{can ? " Fix it, or acknowledge it and say why it is fine." : ""}</p>
        {empty > 0 && (
          <p className="muted" data-testid="findings-empty-fields">
            {empty === 1 ? "1 warning is an empty field" : `${empty} warnings are empty fields`}. The number on the Findings button leaves {empty === 1 ? "it" : "them"} out.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            Could not load the findings: {error}
          </p>
        )}
        {!data && !error && <p className="muted">Checking…</p>}
        {data && (
          <FindingsList
            key={state.model.ref}
            {...data}
            can={can}
            {...targets}
            onOpenFile={onOpenFile}
            onAcknowledge={findings.acknowledge}
            onClear={findings.clear}
            mark={mark}
            // A role with a "Cannot see" list cannot acknowledge findings about contracts (the server refuses).
            noAcknowledge={state.partial ? isContractRule : undefined}
            show={show}
            onShown={onShown}
            onOpenRule={onOpenRules}
            notesOf={notes.of}
            onOpenNote={onOpenNote}
            guardScope="page:findings"
            fallbackFocus={heading}
          />
        )}
      </div>
    </div>
  );
}
