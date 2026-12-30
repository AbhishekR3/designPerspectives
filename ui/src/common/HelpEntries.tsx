/** What is behind each entry of the help card (HelpCard.tsx): the hints, the tour, the keys, what is new, the licences and how to report a problem. */

import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { exportData, inSnapshot, isExport } from "../exportMode";
import { fromHash, hashFor } from "../hooks/useNavigation";
import { peopleLink } from "../pages/PeoplePage";
import type { AppState, ChecklistResponse, HelpNewsResponse } from "../types";
import { helpBlocks } from "../../../src/shared/helpText";
import { HELP_HINTS, SHORTCUT_HINTS, TESTING_SHORTCUT_HINTS, hintsFor, hintText, type HelpHint, type HintNeed } from "../../../src/shared/helpHints";
import { CopyButton } from "./CopyButton";
import { issueAddress, newsAbout, reportLines, SECURITY_ADDRESS, tourAddress, tourCommand, tourStops } from "./helpCardText";
import { flowing, licenceTitle, sourceWords, type LicenceEntry } from "./licencesText";
import { Markdown } from "./Markdown";
import { errorMessage } from "./notify";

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

/** How to work here. `partial`: this person's role has a "Cannot see" list, so the People page is not for them and no hint links to it. */
export function Hints({ project, partial }: { project: string | null; partial: boolean }) {
  const hints = hintsFor(HELP_HINTS, pageHas);
  return (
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
  );
}

export function Keys() {
  const testingKeys = hintsFor(TESTING_SHORTCUT_HINTS, pageHas);
  return (
    <>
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
          <h3>System testing</h3>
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
          <p className="muted help-note">These keys work while the Test mode is on.</p>
        </>
      )}
    </>
  );
}

/** The tour: how to start the demo, or, in the demo itself, its first stops. */
export function Tour({ dp, state }: { dp?: string; state: AppState | null }) {
  const stops = tourStops(state);
  const command = tourCommand(window.location.port);
  const { model, compare } = fromHash();
  const whole = (
    <a href={tourAddress(dp)} target="_blank" rel="noreferrer" data-testid="help-tour-link">
      Open the whole tour
    </a>
  );
  if (stops.length)
    return (
      <>
        <p>This project is the demo: a made-up bank that you can change as you like. The first stops of its tour:</p>
        <ol className="help-stops" data-testid="help-tour-stops">
          {stops.map(({ key, label, line }) => (
            <li key={key}>
              <a href={hashFor(key, model, compare, null)}>{label}</a>
              <span className="muted">{line}</span>
            </li>
          ))}
        </ol>
        <p>{whole} on GitHub. It says at each stop what to press and what to notice.</p>
      </>
    );
  return (
    <>
      <p>The demo is a made-up bank with diagrams, flows, decisions, costs and a small system that really runs. It gets a folder of its own, so nothing here changes.</p>
      <p>Start it in a terminal on your computer:</p>
      <div className="help-command">
        <code data-testid="help-tour-command">{command}</code>
        <CopyButton text={command} testId="help-tour-copy" />
      </div>
      <p>{whole} on GitHub. It says at each stop what to press and what to notice, and how to install dp.</p>
    </>
  );
}

export function News({ dp }: { dp?: string }) {
  const [news, setNews] = useState<HelpNewsResponse | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.helpNews().then(
      (n) => live && setNews(n),
      (e) => live && setProblem(errorMessage(e)),
    );
    return () => void (live = false);
  }, []);
  const blocks = useMemo(() => (news ? helpBlocks("docs/CHANGELOG.md", news.text) : []), [news]);
  return (
    <>
      <p className="muted" role="status" data-testid="help-news-about">
        {problem ? `The list could not be read: ${problem}` : news ? newsAbout(news, dp) : "Reading the list…"}
      </p>
      {news && <div data-testid="help-news">{blocks.map((b, i) => (b.type === "md" ? <Markdown key={i} text={b.text} links /> : null))}</div>}
    </>
  );
}

/** The list of licences. `data-back`: where the focus goes when the person comes back from the text (HelpCard.tsx). */
export function Licences({ entries, onOpen }: { entries: readonly LicenceEntry[]; onOpen(i: number): void }) {
  return (
    <>
      <p>dp is free to use, to change and to pass on under the MIT licence. Its page is built with other people's work, which has licences of its own.</p>
      <ul className="help-entries" role="list" data-testid="help-licences">
        {entries.map((e, i) => (
          <li key={e.names[0]}>
            <button type="button" className="ghost" onClick={() => onOpen(i)} data-back={`licence-${i}`}>
              <span className="grow">{licenceTitle(e)}</span>
              <span className="muted">{e.licence}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function LicenceText({ entry }: { entry: LicenceEntry }) {
  return (
    <>
      <p>
        {entry.names.join(", ")}: {entry.licence}.{" "}
        <a href={entry.source} target="_blank" rel="noreferrer">
          {sourceWords(entry)}
        </a>
      </p>
      <p className="help-licence" data-testid="help-licence-text">
        {flowing(entry.text)}
      </p>
    </>
  );
}

/** Nothing is sent from here: the link opens GitHub, with the headings of a report and the two lines that are shown filled in. */
export function Report({ dp }: { dp?: string }) {
  const lines = reportLines(dp, navigator.userAgent);
  return (
    <>
      <p>
        Problems with dp are collected as issues on GitHub. The link opens a new one there, for which you need an account. You write it and send it yourself. The headings of a report are filled in,
        and of your computer only these two lines:
      </p>
      <ul className="help-lines" role="list" data-testid="help-report-lines">
        <li>{lines.version}</li>
        <li>{lines.environment}</li>
      </ul>
      <p>
        <a href={issueAddress(lines)} target="_blank" rel="noreferrer" data-testid="help-report-link">
          Open GitHub issues
        </a>
      </p>
      <p>Everybody can read an issue: leave out names, addresses and other details of your own systems.</p>
      <p>
        A security problem? Do not write it there.{" "}
        <a href={SECURITY_ADDRESS} target="_blank" rel="noreferrer" data-testid="help-security-link">
          Report it privately
        </a>
        , so that it can be repaired before others read about it.
      </p>
    </>
  );
}
