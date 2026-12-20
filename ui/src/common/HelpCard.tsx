import { useEffect, useState } from "react";
import { api } from "../api";
import { isExport } from "../exportMode";
import type { HelpSearchResponse } from "../types";
import { errorMessage } from "./notify";
import { peopleLink } from "../pages/PeoplePage";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS } from "../../../src/shared/helpHints";

const mac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const MOD = mac ? "Cmd" : "Ctrl";

const withMod = (t: string) => t.replaceAll("{MOD}", MOD);

/** The help card: how to work on the canvas and the shortcut list. It scrolls when the window is short, and Escape closes it. */
export function HelpCard({
  onClose,
  query: initial = "",
  project = null,
}: {
  onClose(): void;
  /** The hub project shown (for the link to People and permissions). */ project?: string | null;
  /** Search this when the card opens (a BMO help chip opens the card on its section). */ query?: string;
}) {
  const [q, setQ] = useState(initial);
  const [found, setFound] = useState<HelpSearchResponse | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setQ(initial), [initial]);
  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setFound(null);
      setProblem(null);
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      api.helpSearch(term, 8).then(
        (r) => live && (setFound(r), setProblem(null)),
        (e) => live && (setFound(null), setProblem(isExport() || /Not in this snapshot/.test(errorMessage(e)) ? "Search is not available in this snapshot." : `Search failed: ${errorMessage(e)}`)),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[aria-modal="true"]')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="float help-card small" data-testid="help-card" role="region" aria-label="Help">
      <div className="help-search">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search dp's help" aria-label="Search dp's help" data-testid="help-search" />
        {problem && (
          <p className="muted small" role="status" data-testid="help-search-problem">
            {problem}
          </p>
        )}
        {found && found.hits.length === 0 && (
          <p className="muted small" role="status" data-testid="help-search-empty">
            Nothing in the help matches.
          </p>
        )}
        {found && found.hits.length > 0 && (
          <ol className="help-results" aria-label="Help search results">
            {found.hits.map((h, i) => (
              <li key={h.id} data-testid={`help-result-${i}`} tabIndex={0}>
                <strong>{h.heading}</strong> <span className="muted">{h.file}</span>
                <p className="muted small">{h.snippet}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
      <ul className="hints">
        {HELP_HINTS.map((h) => (
          <li key={h.id}>
            {withMod(h.text)}
            {h.link && !isExport() && (
              <>
                {" "}
                <a href={peopleLink("roles", project)} data-testid={`help-link-${h.id}`}>
                  {h.link.text}
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
      <h4>Keyboard</h4>
      <dl className="keys" data-testid="help-shortcuts">
        {SHORTCUT_HINTS.map(({ id, keys, text }) => (
          <div key={id} className="key-row">
            <dt>
              {withMod(keys)
                .split(", ")
                .map((x) => (
                  <kbd key={x}>{x}</kbd>
                ))}
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <h4>System testing</h4>
      <dl className="keys" data-testid="help-testing-shortcuts">
        {TESTING_SHORTCUT_HINTS.map(({ id, keys, text }) => (
          <div key={id} className="key-row">
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <p className="muted small">These keys work while the Test mode is on.</p>
    </div>
  );
}
