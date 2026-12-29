/**
 * "Coupling" (Wave 7, COD-12): how many depend on an element and how many it depends on, its instability and its cycle, on the
 * diagram where it is one of the parts. Everything sits in the section's footer: its body is a fieldset that read-only disables.
 */

import { useEffect, useRef } from "react";
import { coverageNote, FIGURES, instabilityText } from "../../../src/shared/metricFigures";
import { MetricMembers } from "../common/MetricMembers";
import { VisibleOnly } from "../common/Visibility";
import { cycleSizes, cycleText, metricMarks, wasText } from "../common/metricsText";
import type { AppState, ElementSummary, MetricsResponse } from "../types";
import { Section } from "./formParts";

export interface Coupling {
  data: MetricsResponse | null;
  error: string | null;
  /** Open the Metrics page at "How it is calculated". */
  onExplain(): void;
}

/** A member pressed here: its own panel takes the focus, which would else be lost with the chip. */
let focusNext: string | null = null;

export function CouplingSection({ element, state, coupling, onReveal }: { element: ElementSummary; state: AppState; coupling: Coupling; onReveal(id: string): void }) {
  const { data, error, onExplain } = coupling;
  const mark = data ? metricMarks(data, state.elements).get(element.id) : undefined;
  const changed = data?.before?.changed.find((c) => c.id === element.id);
  const level = mark ? data!.levels[mark.level] : null;
  const cycle = mark && level ? level.cycles.find((c) => c.id === mark.row.cycle) : undefined;
  const size = cycle && level ? (cycleSizes(level).get(cycle.id) ?? 0) : 0;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Used up by the next element shown, whichever it is: a move that was cancelled must not take the focus later.
    const wanted = focusNext === element.id;
    focusNext = null;
    if (wanted) box.current?.focus();
  }, [element.id]);
  const reveal = (id: string) => {
    focusNext = id === element.id ? null : id;
    onReveal(id);
  };
  const name = (id: string) => state.elements.find((e) => e.id === id)?.name ?? id;
  const was = (figure: "ca" | "ce" | "instability" | "cycle") => (mark ? wasText(figure, mark.row, size, changed?.was) : "");
  return (
    <Section
      title="Coupling"
      testId="coupling"
      defaultOpen
      footer={
        <div ref={box} className="coupling" role="group" aria-label={`Coupling of ${element.name}`} tabIndex={-1}>
          {!data &&
            (error ? (
              <p className="error small" role="alert">
                Could not load the figures: {error}
              </p>
            ) : (
              <p className="muted small" role="status">
                Not known yet.
              </p>
            ))}
          {data?.problem && <p className="error small">{data.problem}</p>}
          {data && !data.problem && !mark && <p className="muted small">Not in this version.</p>}
          {mark && level && (
            <>
              <dl className="facts">
                <dt>Depend on it (Ca)</dt>
                <dd data-testid="coupling-ca">
                  {mark.row.ca}
                  {was("ca")}
                </dd>
                <dt>It depends on (Ce)</dt>
                <dd data-testid="coupling-ce">
                  {mark.row.ce}
                  {was("ce")}
                </dd>
                <dt>{FIGURES.instability.name}</dt>
                <dd data-testid="coupling-instability">
                  {mark.row.instability === null ? "None: it has no lines" : instabilityText(mark.row.instability)}
                  {was("instability")}
                </dd>
                {(cycle || was("cycle")) && (
                  <>
                    <dt>Cycle</dt>
                    <dd data-testid="coupling-cycle">
                      {!cycle ? "In none" : size === 1 ? cycleText(size) : `${size} in it`}
                      {was("cycle")}
                    </dd>
                  </>
                )}
              </dl>
              {changed && !changed.was && <p className="small">New: not in {data!.before!.title}.</p>}
              {changed?.was && <p className="muted small">Compared with {data!.before!.title}.</p>}
              {cycle && <MetricMembers key={cycle.id} ids={cycle.members} label="Members of the cycle" name={name} testId={(id) => `coupling-member-${id}`} onOpen={reveal} />}
              <p className="muted small" data-testid="coupling-coverage">
                {coverageNote(mark.row.lines)} {mark.where.charAt(0).toUpperCase() + mark.where.slice(1)}. <VisibleOnly on={!!state.partial} />
              </p>
            </>
          )}
          <button className="link small" onClick={onExplain} data-testid="coupling-explain">
            How it is calculated
          </button>
        </div>
      }
    >
      {null}
    </Section>
  );
}
