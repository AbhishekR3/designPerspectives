import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { othersOpen } from "./useDismiss";
import { api } from "../api";
import { exportData, inSnapshot, isExport } from "../exportMode";
import type { ChecklistResponse, HelpSearchHit, HelpSearchResponse } from "../types";
import { Icon } from "./icons";
import { Markdown, MarkdownInline } from "./Markdown";
import { errorMessage } from "./notify";
import { peopleLink } from "../pages/PeoplePage";
import { helpBlocks } from "../../../src/shared/helpText";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS, hintsFor, hintText, type HelpHint, type HintNeed } from "../../../src/shared/helpHints";

const mac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const MOD = mac ? "Cmd" : "Ctrl";

const withMod = (t: string) => t.replaceAll("{MOD}", MOD);

/** Whether the page has what a hint speaks of. Outside a static export: everything. In one: what the snapshot holds. */
function pageHas(need: HintNeed): boolean {
  if (!isExport()) return true;
  if (need === "findings" || need === "metrics" || need === "reference" || need === "characteristics") return inSnapshot(`/${need}`);
  // The snapshot always has a checklist answer: an export without the checklist has no items in it.
  if (need === "checklist") return !!(exportData()?.answers["/checklist"] as ChecklistResponse | undefined)?.items.length;
  return false;
}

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

/** What each built-in lens is for and shows: the lens hints as a table, under the hint about lenses. */
function LensTable({ hints }: { hints: readonly HelpHint[] }) {
  return (
    <table className="help-lenses" data-testid="help-lenses">
      <thead>
        <tr>
          <th scope="col">Lens</th>
          <th scope="col">For</th>
          <th scope="col">Shows</th>
        </tr>
      </thead>
      <tbody>
        {hints.flatMap(({ id, lens }) =>
          lens ? (
            <tr key={id}>
              <th scope="row">{lens.name}</th>
              <td>{lens.audience}</td>
              <td>{lens.shows}</td>
            </tr>
          ) : (
            []
          ),
        )}
      </tbody>
    </table>
  );
}

/** The help card: how to work on the canvas and the shortcut list. It scrolls when the window is short, and Escape closes it. */
export function HelpCard({
  onClose,
  query: initial = "",
  project = null,
  partial = false,
}: {
  onClose(): void;
  /** This person's role has a "Cannot see" list, so the People page is not for them and no hint links to it. */ partial?: boolean;
  /** The hub project shown (for the link to People and permissions). */ project?: string | null;
  /** Search this when the card opens (a BMO help chip opens the card on its section). */ query?: string;
}) {
  const card = useRef<HTMLDivElement>(null);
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
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A page or a dialog covers the card, and a menu beside it was opened after it. In the card itself the key is for the card.
      if (!card.current?.contains(document.activeElement) && othersOpen()) return;
      e.stopPropagation();
      e.preventDefault(); // one Escape closes one thing (`useDismiss`)
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const testingKeys = hintsFor(TESTING_SHORTCUT_HINTS, pageHas);
  const hints = hintsFor(HELP_HINTS, pageHas);
  return (
    <div ref={card} className="float help-card small" data-testid="help-card" role="region" aria-label="Help">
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
        {found && found.hits.length > 0 && <HelpResults key={found.query} hits={found.hits} />}
      </div>
      <ul className="hints">
        {hints
          .filter((h) => !h.lens)
          .map((h) => (
            <li key={h.id}>
              {withMod(hintText(h, pageHas))}
              {h.id === "hint-lenses" && <LensTable hints={hints} />}
              {h.link && !partial && !isExport() && (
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
        {hintsFor(SHORTCUT_HINTS, pageHas).map(({ id, keys, text }) => (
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
      {testingKeys.length > 0 && (
        <>
          <h4>System testing</h4>
          <dl className="keys" data-testid="help-testing-shortcuts">
            {testingKeys.map(({ id, keys, text }) => (
              <div key={id} className="key-row">
                <dt>
                  <kbd>{keys}</kbd>
                </dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <p className="muted small">These keys work while the Test mode is on.</p>
        </>
      )}
    </div>
  );
}
