/**
 * The help card: a search in dp's own help and the entries of `helpCardText.ts`, each shown in the same card (HelpEntries.tsx). It opens above a
 * diagram, on the pages of the server (Shell.tsx) and in a static export, which has no search, because there is no server to ask.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import LICENCES from "../licences.txt?raw";
import { othersOpen } from "./useDismiss";
import { api } from "../api";
import { isExport } from "../exportMode";
import type { AppState, HelpSearchHit, HelpSearchResponse } from "../types";
import { Icon } from "./icons";
import { Markdown, MarkdownInline } from "./Markdown";
import { keepArrows } from "./menuArrows";
import { errorMessage } from "./notify";
import { plural } from "./plural";
import { helpBlocks } from "../../../src/shared/helpText";
import { helpEntries, type HelpEntry, type HelpEntryId, type HelpPlace } from "./helpCardText";
import { Hints, Keys, Licences, LicenceText, News, Report, Tour } from "./HelpEntries";
import { licenceEntries, licenceTitle } from "./licencesText";

/** The whole text of a found section (up to the size the server sends), or what stands for it. */
function HelpSection({ hit }: { hit: HelpSearchHit }) {
  const text = hit.text ?? hit.snippet;
  const blocks = useMemo(() => helpBlocks(hit.file, text), [hit.file, text]);
  if (!blocks.length) return <p className="muted">This heading has no text of its own.</p>;
  return (
    <>
      {blocks.map((b, i) => {
        if (b.type === "md") return <Markdown key={i} text={b.text} links />;
        if (b.type === "text") return <p key={i}>{b.text}</p>;
        // The card is too narrow for columns: each row stands as its first cell, with the others under it (named when there are several).
        return (
          <dl key={i}>
            {b.rows.map(([first = "", ...rest], j) => (
              <div key={j}>
                <dt>
                  <MarkdownInline text={first} links />
                </dt>
                {rest.map((c, k) => (
                  <dd key={k}>
                    {rest.length > 1 && <span className="muted">{b.head[k + 1]}: </span>}
                    <MarkdownInline text={c} links />
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        );
      })}
      {hit.textCut && (
        <p className="muted" data-testid="help-text-cut">
          Cut here: this section is longer. The rest is in {hit.file}.
        </p>
      )}
    </>
  );
}

/** What the search found: each result opens to its whole text and closes again, one at a time. */
function HelpResults({ hits }: { hits: HelpSearchHit[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = useRef<HTMLButtonElement>(null);
  // Another result closed above this one, so its button may have left the card: bring it back into sight.
  useLayoutEffect(() => {
    opened.current?.scrollIntoView({ block: "nearest" });
  }, [openId]);
  return (
    <ol className="help-results" aria-label="Help search results">
      {hits.map((h, i) => {
        const open = h.id === openId;
        return (
          <li key={h.id} data-testid={`help-result-${i}`}>
            <button
              type="button"
              className="ghost"
              ref={open ? opened : undefined}
              aria-expanded={open}
              aria-controls={open ? "help-result-text" : undefined}
              onClick={() => setOpenId(open ? null : h.id)}
            >
              <Icon name="chevron" size={12} className="help-chevron" />
              <span>
                <strong>{h.heading}</strong> <span className="muted">{h.file}</span>
                {!open && h.snippet && <span className="muted small help-excerpt">{h.snippet}</span>}
              </span>
            </button>
            {open && (
              <div id="help-result-text" className="help-text" data-testid="help-result-text">
                <HelpSection hit={h} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The search in dp's own help. `children`: what is there while nothing is searched for. */
function HelpSearch({ q, setQ, children }: { q: string; setQ(q: string): void; children: ReactNode }) {
  const [found, setFound] = useState<HelpSearchResponse | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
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
        (e) => live && (setFound(null), setProblem(`Search failed: ${errorMessage(e)}`)),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q]);
  return (
    <>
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
        {/* Always there, so that a screen reader hears it change. */}
        <p className="visually-hidden" role="status" data-testid="help-search-found">
          {found && found.hits.length > 0 && plural(found.hits.length, "result")}
        </p>
        {found && found.hits.length > 0 && <HelpResults key={found.query} hits={found.hits} />}
      </div>
      {!q.trim() && children}
    </>
  );
}

function Entries({ entries, onOpen }: { entries: readonly HelpEntry[]; onOpen(id: HelpEntryId): void }) {
  return (
    <ul className="help-entries" role="list" data-testid="help-entries">
      {entries.map(({ id, icon, label, line }) => (
        <li key={id}>
          <button type="button" className="ghost" onClick={() => onOpen(id)} data-back={id} data-testid={`help-entry-${id}`}>
            <Icon name={icon} size={16} />
            <span className="grow">
              <strong>{label}</strong>
              <span className="muted">{line}</span>
            </span>
            <Icon name="chevron" size={12} className="help-chevron" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What the card shows after its first screen: an entry, and in Licences the text of one of them. */
interface View {
  id: HelpEntryId;
  licence?: number;
}

/**
 * It scrolls when the window is short. Escape goes one step back, and on the first screen it closes the card. A step forward gives the focus to the
 * heading, a step back to the button that led there, and closing gives it to the Help button (`data-help-button`).
 */
export function HelpCard({
  onClose,
  at,
  dp,
  query = "",
  asked = 0,
  project = null,
  state = null,
}: {
  onClose(): void;
  at: "project" | "server";
  /** The version of the server. */ dp?: string;
  /** Search this when the card opens (a BMO help chip opens the card on its section). */ query?: string;
  /** Counts what was asked for from elsewhere: a new number starts the card again with `query`, also when it is the same one. */ asked?: number;
  /** The hub project shown (for the link to People and permissions). */ project?: string | null;
  state?: AppState | null;
}) {
  const card = useRef<HTMLDivElement>(null);
  const place: HelpPlace = isExport() ? "export" : at;
  const entries = helpEntries(place, dp);
  const licences = useMemo(() => licenceEntries(LICENCES), []);
  const [q, setQ] = useState(query);
  const [view, setView] = useState<View | null>(null);
  const [shown, setShown] = useState({ query, asked });
  if (shown.query !== query || shown.asked !== asked) {
    setShown({ query, asked });
    setQ(query);
    setView(null);
  }

  /** Where the focus goes once the step has been drawn: the heading, or the button with this `data-back`. */
  const focusOn = useRef<"heading" | { back: string } | null>(null);
  const go = (to: View) => {
    focusOn.current = "heading";
    setView(to);
  };
  const back = useCallback(
    (withFocus: boolean) => {
      if (!view) return;
      if (withFocus) focusOn.current = { back: view.licence === undefined ? view.id : `licence-${view.licence}` };
      setView(view.licence === undefined ? null : { id: view.id });
    },
    [view],
  );
  useLayoutEffect(() => {
    const to = focusOn.current;
    focusOn.current = null;
    if (!to || !card.current) return;
    if (to === "heading") card.current.scrollTop = 0;
    card.current.querySelector<HTMLElement>(to === "heading" ? "h2" : `[data-back="${to.back}"]`)?.focus();
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const inCard = !!card.current?.contains(document.activeElement);
      // A page or a dialog covers the card, and a menu beside it was opened after it. In the card itself the key is for the card.
      if (!inCard && othersOpen(at === "server")) return;
      e.stopPropagation();
      e.preventDefault(); // one Escape closes one thing (`useDismiss`)
      // With the focus elsewhere on the page it stays there.
      if (view) back(inCard);
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, at, view, back]);
  useLayoutEffect(() => {
    const el = card.current;
    // Still on the page here: what has the focus in the card goes with it.
    return () => void (el?.contains(document.activeElement) && document.querySelector<HTMLElement>("[data-help-button]")?.focus());
  }, []);

  const licence = view?.licence === undefined ? undefined : licences[view.licence];
  const first = <Entries entries={entries} onOpen={(id) => go({ id })} />;
  return (
    <div ref={card} className="float help-card small" data-testid="help-card" role="region" aria-label="Help" onKeyDown={keepArrows}>
      {!view &&
        (place === "export" ? (
          first
        ) : (
          <HelpSearch q={q} setQ={setQ}>
            {first}
          </HelpSearch>
        ))}
      {!view && !q.trim() && place === "server" && <p className="help-foot muted">Open a project to read how to work on its diagrams, and the keys.</p>}
      {!view && dp && (
        <p className="help-foot muted" data-testid="help-version">
          dp {dp}
        </p>
      )}
      {view && (
        <>
          <div className="help-head">
            <button type="button" className="ghost icon" onClick={() => back(true)} aria-label={licence ? "Back to the licences" : "Back to the help"} title="Back (Escape)" data-testid="help-back">
              <Icon name="back" />
            </button>
            <h2 tabIndex={-1}>{licence ? licenceTitle(licence) : entries.find((e) => e.id === view.id)?.label}</h2>
          </div>
          <div className="help-body" data-testid={`help-body-${view.id}`}>
            {view.id === "work" && <Hints project={project} partial={!!state?.partial} />}
            {/* The script of an export is without them: the tour names parts of the demo, which an export of it may leave out for a role. */}
            {!__DP_EXPORT_BUILD__ && view.id === "tour" && <Tour dp={dp} state={state} />}
            {view.id === "keys" && <Keys />}
            {!__DP_EXPORT_BUILD__ && view.id === "news" && <News dp={dp} />}
            {view.id === "licences" && (licence ? <LicenceText entry={licence} /> : <Licences entries={licences} onOpen={(i) => go({ id: "licences", licence: i })} />)}
            {!__DP_EXPORT_BUILD__ && view.id === "report" && <Report dp={dp} />}
          </div>
        </>
      )}
    </div>
  );
}
