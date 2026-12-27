/**
 * "What can Sam do here?" and "What can I do here?" (SEC-04): a person's role in one project and what it lets them do, in
 * the plain-word groups of the permission table, each permission with its one sentence. The words come from
 * `src/shared/roleWords.ts`, so the page and the server say the same.
 */

import { Modal } from "../panels/formParts";
import type { HeldGroups } from "../../../src/shared/roleWords";

export function HeldList({
  held,
  role,
  noAccess,
  hides,
  who,
  testId = "what-can-do",
}: {
  held: HeldGroups;
  role: string | null;
  noAccess?: string | null;
  /** What the role does not show, in words (null: it shows everything). */
  hides?: string | null;
  who: string;
  testId?: string;
}) {
  return (
    <div className="what-can-do" data-testid={testId}>
      {role && (
        <p>
          {who === "you" ? "Your role here" : `Role of ${who} here`}: <strong data-testid={`${testId}-role`}>{role}</strong>.
        </p>
      )}
      {hides && <p data-testid={`${testId}-hides`}>{hides}</p>}
      {noAccess && (
        <p className="warn-note" data-testid={`${testId}-none`}>
          {noAccess}
        </p>
      )}
      {held.groups.map((g) => (
        <section key={g.group}>
          <h3>{g.group}</h3>
          <ul>
            {g.permissions.map((p) => (
              <li key={p.name}>
                <code>{p.name}</code> <span className="muted">{p.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {held.hub && held.hub.length > 0 && (
        <section>
          <h3>Hub permissions</h3>
          <ul>
            {held.hub.map((p) => (
              <li key={p.name}>
                <code>{p.name}</code> <span className="muted">{p.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!noAccess && held.groups.length === 0 && <p className="muted">Nothing is allowed here.</p>}
    </div>
  );
}

export function WhatCanDoDialog({ title, onClose, children, testId = "what-can-do-dialog" }: { title: string; onClose(): void; children: React.ReactNode; testId?: string }) {
  return (
    <Modal title={title} onClose={onClose} testId={testId}>
      {children}
      <div className="modal-actions">
        <button className="primary" onClick={onClose} data-autofocus data-testid={`${testId}-close`}>
          Close
        </button>
      </div>
    </Modal>
  );
}
