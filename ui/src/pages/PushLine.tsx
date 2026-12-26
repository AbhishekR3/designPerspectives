/** Where a project's commits go, in its box on the History page (DRF-07), with the buttons that open the two dialogs. Words and rules: `common/pushText.ts`. */

import { knownText, lineView, NOT_ACCEPTED, proposedBy, UNACCEPTED, WAITS_FOR_ACCEPT } from "../common/pushText";
import type { PushLoad } from "../hooks/usePushStates";
import { ago } from "./HomePage";
import { Words } from "./PeopleTab";

export function PushLine({
  project,
  label,
  name,
  also,
  load,
  onPush,
  onRemote,
}: {
  project: string;
  /** What heads the line in a hub; "" for a single project. */
  label: string;
  /** Said with each button's name, for a screen reader; "" for a single project. */
  name: string;
  /** The other projects in the same repository, where the line shows with one project chosen. */
  also: string;
  load: PushLoad;
  onPush(): void;
  onRemote(address: string): void;
}) {
  const s = load.state;
  if (!s) {
    return (
      <div className="push-line" data-testid={`push-line-${project}`}>
        <p className="warn-note" data-testid={`push-error-${project}`}>
          {label && <strong>{label}: </strong>}Could not read where this project pushes to: {load.error}
        </p>
      </div>
    );
  }
  const view = lineView(s);
  const who = name && <span className="sr-only"> {name}</span>;
  const look = (address: string, testId: string) => (
    <button type="button" onClick={() => onRemote(address)} aria-haspopup="dialog" data-testid={testId}>
      Look at it…{who}
    </button>
  );
  return (
    <div className="push-line" data-testid={`push-line-${project}`}>
      <div className="push-facts">
        <p data-testid={`push-known-${project}`}>
          {label && <strong>{label}: </strong>}
          {knownText(s)}
        </p>
        {also && <p className="muted small">This repository also holds {also}.</p>}
        {s.remote && (
          <p className="muted small" data-testid={`push-address-${project}`}>
            <code>{s.remote.address}</code>
            {s.remote.credential !== null && `, with the saved token "${s.remote.credential}"`}
            {view.notAccepted && `, ${NOT_ACCEPTED}`}
          </p>
        )}
        {s.lastPush && (
          <p className="muted small" data-testid={`push-last-${project}`}>
            Last push {ago(s.lastPush.at)}.
          </p>
        )}
        {view.notAccepted && (
          <p className="push-waits" data-testid={`push-unaccepted-${project}`}>
            <span>{UNACCEPTED}</span>
            {view.accept ? look(s.remote!.address, `remote-accept-${project}`) : <span>{WAITS_FOR_ACCEPT}</span>}
          </p>
        )}
        {s.proposed && (
          <p className="push-waits" data-testid={`push-proposed-${project}`}>
            <span>
              {proposedBy(s.proposed.by, ago(s.proposed.at))} <code>{s.proposed.address}</code>
            </span>
            {view.accept ? look(s.proposed.address, `remote-look-${project}`) : <span>{WAITS_FOR_ACCEPT}</span>}
          </p>
        )}
        {s.remoteProblem && (
          <p className="warn-note" data-testid={`push-problem-${project}`}>
            <Words text={s.remoteProblem} />
          </p>
        )}
        {view.refused && (
          <p className="muted small" data-testid={`push-refused-${project}`}>
            <Words text={view.refused} />
          </p>
        )}
      </div>
      {(view.push || view.remote) && (
        <span className="hist-pending-actions">
          {view.push && (
            <button type="button" onClick={onPush} aria-haspopup="dialog" data-testid={`push-open-${project}`}>
              Push…{who}
            </button>
          )}
          {view.remote && (
            <button type="button" onClick={() => onRemote(s.remote?.address ?? "")} aria-haspopup="dialog" data-testid={`remote-open-${project}`}>
              {view.remote}
              {who}
            </button>
          )}
        </span>
      )}
    </div>
  );
}
