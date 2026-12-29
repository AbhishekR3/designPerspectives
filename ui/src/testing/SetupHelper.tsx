import { useEffect, useRef } from "react";
import { CopyButton } from "../common/CopyButton";
import type { TestingActions } from "../hooks/useTesting";
import { Modal } from "../panels/formParts";
import type { AppState, InterceptPoint, TestingState } from "../types";
import { TestingSettings } from "./TestingSettings";
import { EmptyNote } from "../common/Empty";

const POINT_STATE: Record<InterceptPoint["state"], string> = { open: "open", saved: "saved", error: "error" };

/** Every intercept point: what it forwards to, the base URL to give the calling service, and a way to open or close it. */
export function SetupHelper({
  state,
  testing,
  actions,
  onReveal,
  onClose,
}: {
  state: AppState;
  testing: TestingState;
  actions: TestingActions;
  onReveal(relationshipId: string): void;
  onClose(): void;
}) {
  const name = (id: string) => state.elements.find((e) => e.id === id)?.name ?? id;
  /** Whose calls a point takes: also in the name of its buttons, which say the same in every row. */
  const between = (p: InterceptPoint) => `${name(p.callerId)} → ${p.stageId ? "stage" : name(p.targetElementId)}`;
  const anySaved = testing.points.some((p) => p.state === "saved");
  // The button that opened or closed a point goes with its row or its state: the keyboard stays in the dialog.
  const body = useRef<HTMLDivElement>(null);
  const shown = testing.points.map((p) => `${p.id} ${p.state}`).join();
  useEffect(() => {
    if (document.activeElement === document.body) body.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
  }, [shown]);
  return (
    <Modal title="Intercept points" onClose={onClose} wide testId="testing-setup">
      <div className="setup-body" ref={body}>
        <p className="small">
          An intercept point is a local address that passes calls on to the real service. Point the calling service at its base URL, and its calls show in the run log (under Details, at the right),
          where they can be paused.
        </p>
        <p className="small muted">To add one, click a line on the diagram, open Details at the right, then press Open intercept point.</p>
        {testing.points.length === 0 ? (
          <EmptyNote>No intercept points yet.</EmptyNote>
        ) : (
          <table className="points-table small" data-testid="points-table">
            <thead>
              <tr>
                <th>Calls</th>
                <th>Forwards to</th>
                <th>Base URL</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {testing.points.map((p) => (
                <tr key={p.id} data-testid={`point-row-${p.id}`}>
                  <td>
                    <button className="link" onClick={() => onReveal(p.relationshipId)} title="Show this line on the diagram">
                      {between(p)}
                    </button>
                  </td>
                  <td>
                    <code>{p.target}</code>
                  </td>
                  <td>
                    {p.url ? (
                      <span className="row">
                        <code>{p.url}</code>
                        <CopyButton text={p.url} className="small" testId={`point-copy-${p.id}`} />
                      </span>
                    ) : (
                      <span className="muted">{p.port ? `port ${p.port}` : "none"}</span>
                    )}
                  </td>
                  <td>
                    <span className={`point-state ${p.state}`}>{POINT_STATE[p.state]}</span>
                    {p.error && <div className="danger">{p.error}</div>}
                  </td>
                  <td>
                    {p.state === "open" ? (
                      <button className="small" onClick={() => void actions.closePoint(p.id)} aria-label={`Close ${between(p)}`} data-testid={`point-close-${p.id}`}>
                        Close
                      </button>
                    ) : (
                      <button className="small" onClick={() => void actions.openPoint(p.relationshipId, p.stageId)} aria-label={`Open ${between(p)}`} data-testid={`point-open-${p.id}`}>
                        Open
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {anySaved && (
          <div className="row">
            <button onClick={() => void actions.startSaved()} data-testid="points-start-saved">
              Start saved points
            </button>
          </div>
        )}
        <TestingSettings testing={testing} actions={actions} />
      </div>
    </Modal>
  );
}
