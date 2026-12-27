/** What git would start in a repository, and the one OK for it: in the commit panel and in the Push dialog (DRF-07). */

import { useId, useState } from "react";
import { api, ApiError } from "../api";
import { programText, PROGRAMS_ELSEWHERE_RISK, PROGRAMS_HOLDS, PROGRAMS_OTHERS } from "../common/commitText";
import { errorMessage } from "../common/notify";
import type { GitPrograms } from "../types";
import { Words } from "./PeopleTab";

export interface ProgramsWords {
  intro: string;
  someoneElse: string;
}

export function ProgramsBlock({
  project,
  programs,
  words,
  testId,
  reload,
  onAccepted,
}: {
  project: string | null;
  programs: GitPrograms;
  words: ProgramsWords;
  /** The first part of the test IDs. */
  testId: string;
  reload(): Promise<void>;
  onAccepted(): void;
}) {
  const [elsewhere, setElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const riskId = useId();
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.acceptPrograms(project, { hash: programs.hash, elsewhere });
      onAccepted();
      await reload();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? "The programs changed since they were shown. Look at the list again." : errorMessage(e));
      await reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="commit-programs" aria-labelledby={headingId} data-testid={`${testId}-programs`}>
      <h4 id={headingId}>Programs of this repository</h4>
      <p>{words.intro}</p>
      <ul>
        {programs.list.map((p) => (
          <li key={`${p.kind} ${p.name} ${p.from} ${p.value ?? ""}`}>
            <code>{programText(p)}</code>
          </li>
        ))}
      </ul>
      <p className="muted small">{PROGRAMS_HOLDS}</p>
      <div role="alert">{error && <p className="error-text">{error}</p>}</div>
      {programs.canAccept ? (
        <>
          <label className="check">
            <input type="checkbox" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} aria-describedby={riskId} data-testid={`${testId}-elsewhere`} />
            Also for {PROGRAMS_OTHERS}
          </label>
          <p className="muted small" id={riskId}>
            {PROGRAMS_ELSEWHERE_RISK}
          </p>
          <button type="button" className="commit-accept" onClick={() => void accept()} aria-disabled={busy} data-testid={`${testId}-accept`}>
            Accept these programs
          </button>
        </>
      ) : (
        <p className="warn-note" data-testid={`${testId}-accept-elsewhere`}>
          <Words text={words.someoneElse} />
        </p>
      )}
    </section>
  );
}
