/**
 * What git holds of one decision, at the side of its document (REC-04): who changed it and when, newest first, each with the way to the version
 * that the commit made. Only main has a history: a draft shows main's and says so, an older version the one up to it. Nothing stands here
 * outside a git repository, and a static export does not ask.
 */

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { COMMITS_FIRST, commitWords } from "../common/decisionText";
import { timeAgo } from "../common/timeAgo";
import { VisibleOnly } from "../common/Visibility";
import { hashFor, keyFromHash } from "../hooks/useNavigation";
import { useVersionAnswer } from "../hooks/useVersionAnswer";
import { HISTORY_ENDS } from "../../../src/shared/hidingWords";
import type { AppState, Decision, DecisionCommit } from "../types";

export function DecisionHistory({ d, state, opening }: { d: Decision; state: AppState; opening: boolean }) {
  const ask = useCallback(() => api.decisionHistory(d.id), [d.id]);
  const { data, error } = useVersionAnswer(state, `/decisions/${d.id}/history`, ask, true, opening);
  const [whole, setWhole] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  // As on the History page: the button stays in sight of a person with a keyboard when the list above it grows.
  useLayoutEffect(() => {
    if (button.current?.matches(":focus-visible")) button.current.scrollIntoView({ block: "nearest" });
  }, [whole]);
  const said = error ? `The history could not be read: ${error}` : data?.problem;
  if (!said && !(data?.git && (data.commits.length || data.uncommitted || data.partial))) return null;
  const commits = data?.commits ?? [];
  const more = commits.length - COMMITS_FIRST;
  const { ref } = state.model;
  /** The version on screen has no link to itself. */
  const here = (c: DecisionCommit) => ref.startsWith("ref:") && c.sha.startsWith(ref.slice("ref:".length));
  return (
    <section className="dec-history" aria-labelledby="dec-history-title" data-testid="decision-history">
      <h3 id="dec-history-title">
        History
        {ref.startsWith("draft:") && <span className="muted small"> of the main model</span>} <VisibleOnly on={!!data?.partial} />
      </h3>
      {said ? (
        <p className="muted small">{said}</p>
      ) : (
        <>
          {(commits.length > 0 || data?.uncommitted) && (
            <ul role="list">
              {data?.uncommitted && <li data-testid="decision-uncommitted">{data.uncommitted === "new" ? "Not committed yet" : "Changed since the last commit"}</li>}
              {(whole ? commits : commits.slice(0, COMMITS_FIRST)).map((c) => (
                <li key={c.sha} data-testid="decision-commit">
                  {here(c) ? (
                    <span>{commitWords(c)}</span>
                  ) : (
                    <a href={hashFor(keyFromHash() ?? "landscape", `ref:${c.sha}`, null, `decisions/${d.id}`)} title="Show the decision as this commit left it">
                      {commitWords(c)}
                    </a>
                  )}
                  <span className="muted small">
                    {" "}
                    · <time dateTime={c.date}>{timeAgo(c.date)}</time> · {c.author}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {more > 0 && (
            <button ref={button} type="button" className="add" aria-expanded={whole} onClick={() => setWhole(!whole)} data-testid="decision-history-more">
              {whole ? "Show fewer" : `${more} more`}
            </button>
          )}
          {data?.more && (whole || more <= 0) && <p className="muted small">Older ones are in git.</p>}
          {data?.partial && <p className="muted small">{HISTORY_ENDS}</p>}
        </>
      )}
    </section>
  );
}
