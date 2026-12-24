/**
 * Findings (MOD-19): a page over the diagram with what dp found, in the version shown, that needs a look, and the
 * acknowledgements of it. The list itself is common/Findings.tsx; this page gives it the model's names and the moves.
 */

import { useEffect, useRef, useState } from "react";
import { FindingsList } from "../common/Findings";
import { findingsSummary, targetName, viewTitle } from "../common/findingsText";
import { Icon } from "../common/icons";
import { dialogOpen } from "../panels/formParts";
import type { FindingsApi } from "../hooks/useFindings";
import type { AppState, ObjectTarget } from "../types";

interface Props {
  state: AppState;
  findings: FindingsApi;
  can: boolean;
  onClose(): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  /** Open a code file for reading; absent in a static export. */
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
}

export function FindingsPage({ state, findings, can, onClose, onReveal, onOpenDiagram, onOpenFile }: Props) {
  const { data, error, loading, reload } = findings;
  const heading = useRef<HTMLHeadingElement>(null);

  const root = useRef<HTMLDivElement>(null);

  // What a Reload found is said: the page may look the same as before, or change far from the button.
  const [asked, setAsked] = useState(false);
  const [checked, setChecked] = useState("");
  useEffect(() => {
    if (!asked || loading) return;
    setAsked(false);
    if (data && !error) setChecked(`Checked again: ${findingsSummary(data.findings)}.`);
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

  const elementName = (id: string) => state.elements.find((e) => e.id === id)?.name ?? null;
  const reveal = (target: ObjectTarget): (() => void) | null => {
    if (target.type === "element") return elementName(target.id) === null ? null : () => onReveal(target.id);
    if (target.type === "relationship") {
      const r = state.relationships.find((x) => x.id === target.id);
      return r && elementName(r.sourceId) !== null ? () => onReveal(r.id) : null;
    }
    if (target.type === "diagram") return viewTitle(target.id, state) === undefined ? null : () => onOpenDiagram(target.id);
    return null;
  };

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
        <span className="grow" />
        <span className="muted small" data-testid="findings-count">
          {data ? findingsSummary(data.findings) : ""}
        </span>
        <button
          onClick={() => {
            setChecked("");
            setAsked(true);
            reload();
          }}
          aria-busy={loading}
          title="Check again: a change of the code does not show by itself"
          data-testid="findings-reload"
        >
          Reload
        </button>
      </header>
      <div className="notes-body-wrap">
        <p className="visually-hidden" role="status" data-testid="findings-reloaded">
          {checked}
        </p>
        <p className="muted">What dp found in this version of the model that needs a look.{can ? " Fix it, or acknowledge it and say why it is fine." : ""}</p>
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
            targetName={(t) => targetName(t, state)}
            elementName={elementName}
            reveal={reveal}
            onOpenFile={onOpenFile}
            onAcknowledge={findings.acknowledge}
            onClear={findings.clear}
            guardScope="page:findings"
            fallbackFocus={heading}
          />
        )}
      </div>
    </div>
  );
}
