/**
 * "Digests of the code" on the Import page (COD-13): where the digest of each container and component stands, building them again, reading one
 * (`ImportDigest.tsx`), and asking BMO for summaries, one part at a time. Names and reasons come from the model and the code: they are shown as text.
 */

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as words from "../../../src/shared/digestWords";
import { BmoSheet } from "../common/BmoSheet";
import * as text from "../common/digestsText";
import { Icon } from "../common/icons";
import type { DigestsApi } from "../hooks/useDigests";
import type { AppState, BmoStatus, DigestBuildResult, DigestRow, DigestsResponse } from "../types";
import { DigestDialog, NextPart, StateWord, SummaryAnswer, type Round } from "./ImportDigest";
import { canDecideSummary } from "./importPermissions";
import type { OpenFile } from "./InterviewFields";

/** The buttons above the list, for `DigestsApi.building`; a row's is its ID. */
const ALL = "all of them";
const DUE = "what is out of date";

const NOBODY: ReadonlySet<string> = new Set();

/** The line that says that dp builds: why the buttons of the other builds wait. */
const BUILDING_ID = "digests-building";
/** For a build's button: what runs is another one's. */
const waits = (building: string | null, own: string) => (building !== null && building !== own ? { "aria-disabled": true, "aria-describedby": BUILDING_ID } : {});

export function ImportDigests({ digests, state, bmo, onOpenFile }: { digests: DigestsApi; state: AppState; bmo: BmoStatus | null; onOpenFile: OpenFile }) {
  const { data, error, looking, building } = digests;
  const can = state.can.import;
  const mine = canDecideSummary(state);
  const [opened, setOpened] = useState<DigestRow | null>(null);
  /** The rows whose buttons were pressed: they stay in the short list, where the focus comes back to them. */
  const [used, setUsed] = useState(NOBODY);
  const use = (id: string) => setUsed((ids) => new Set([...ids, id]));
  /** The part whose summary BMO is asked for, in the sheet; and those it was asked for since the sheet opened. */
  const [asking, setAsking] = useState<DigestRow | null>(null);
  const [asked, setAsked] = useState(NOBODY);
  const [changes, setChanges] = useState(0);
  /** What "Look again" found. It is read out, and gone once the page shows a newer answer: a build or another look would make it untrue. */
  const [told, setTold] = useState<DigestsResponse | null>(null);
  /** Looks that failed: the same reason is said again for each. */
  const [failed, setFailed] = useState(0);
  const look = async () => {
    setTold(null);
    const got = await digests.look();
    if (got) setTold(got);
    else setFailed((n) => n + 1);
  };
  /** The summary of the part in the sheet is another one: so is the list, and the dialog below the sheet. */
  const changed = () => {
    digests.changed();
    setChanges((n) => n + 1);
  };
  // A build changes what the open digest says.
  const { built } = digests;
  useEffect(() => {
    if (built) setChanges((n) => n + 1);
  }, [built]);
  const goOn = (row: DigestRow) => {
    // Closed first, so that the focus is back in the list for when the next sheet closes.
    flushSync(() => {
      setAsking(null);
      setOpened(null);
    });
    setAsking(row);
  };
  // Only for who may keep a summary: for anybody else each part would be the next one for ever.
  const rows = data?.rows ?? [];
  const round: Round | undefined = asking && can ? { next: text.nextToAsk(rows, asking.id, asked), none: text.noneLeftText(rows, asking.id, asked), onNext: goOn } : undefined;
  /** BMO was asked, or dp refused to: in this round the part does not come again. The list can be another one by now: with a summary that waits, or a digest that is out of date. */
  const wasAsked = (id: string) => {
    setAsked((ids) => new Set([...ids, id]));
    if (can) changed();
  };
  const box = useRef<HTMLDivElement>(null);
  /** Where the focus is in this section: the place of its row in the list, or -1 above the list; null when it is elsewhere, as in a dialog. */
  const focusIn = useRef<number | null>(null);
  const rowsShown = () => [...(box.current?.querySelectorAll(".import-digest-row") ?? [])];
  // What has the focus can go by itself: the button for what is out of date, and a row that needs no look any more. The focus goes on to the row
  // that took its place, else to the buttons above the list.
  useEffect(() => {
    const was = focusIn.current;
    if (was === null || document.activeElement !== document.body) return;
    const rows = rowsShown();
    const row = was < 0 ? undefined : rows[Math.min(was, rows.length - 1)];
    (row?.querySelector("button") ?? box.current?.querySelector<HTMLElement>('[data-testid="digests-build-all"], [data-testid="digests-look"]'))?.focus();
  });
  const nothing = data !== null && data.problem === undefined && data.rows.length === 0;
  const shows = data !== null && text.listShows(data);
  return (
    <div
      className="import-digests"
      ref={box}
      onFocus={(e) => (focusIn.current = e.target.closest('[role="dialog"]') ? null : rowsShown().findIndex((r) => r.contains(e.target)))}
      onBlur={() => (focusIn.current = null)}
      data-testid="digests"
    >
      {state.model.ref !== "main" && <p className="small">{text.OF_MAIN}</p>}
      {error !== null && (
        <p key={failed} className="error-text" role="alert" data-testid="digests-error">
          dp could not look at the digests: {error}
        </p>
      )}
      {!data && error === null && (
        <p className="muted" role="status" data-testid="digests-looking">
          {text.LOOKING}
        </p>
      )}
      {shows && <Head data={data} mine={mine} />}
      <div className="row wrap">
        {can && data && data.problem === undefined && <BuildButtons data={data} digests={digests} />}
        {(data || error !== null) && (
          <button onClick={() => void look()} aria-busy={looking && building === null} data-testid="digests-look">
            Look again
          </button>
        )}
      </div>
      <p className="visually-hidden" role="status" data-testid="digests-said">
        {told !== null && told === data && (told.problem ?? text.headText(told))}
      </p>
      <div role="status" data-testid="digests-result">
        {building !== null && !digests.built && (
          <p className="small" id={BUILDING_ID}>
            {text.BUILDING}
          </p>
        )}
        {digests.built && <Built result={digests.built} rows={data?.rows ?? []} />}
      </div>
      {digests.refused !== null && (
        <p className="error-text" role="alert" data-testid="digests-refused">
          {digests.refused}
        </p>
      )}
      {data?.problem !== undefined && <p data-testid="digests-problem">{data.problem}</p>}
      {nothing && <p data-testid="digests-problem">{words.NO_PARTS}</p>}
      {/* Without a look at the code nothing can be built, and what is there can still be read. */}
      {shows && <List rows={data.rows} problem={data.problem} digests={digests} can={can && data.problem === undefined} mine={mine} used={used} onUse={use} onOpen={setOpened} />}
      {data && data.noCode > 0 && (
        <p className="muted small" data-testid="digests-no-code">
          {text.withoutPathsText(data.noCode)}
        </p>
      )}
      {data && data.gone.length > 0 && (
        <details className="import-details" data-testid="digests-gone">
          <summary>
            {words.FILES_OF_GONE} ({data.gone.length})
          </summary>
          {can && <p className="muted small">{text.GONE_HINT}</p>}
          <ul>
            {data.gone.map((g) => (
              <li key={g.id}>{words.goneText(g)}</li>
            ))}
          </ul>
        </details>
      )}
      {opened && (
        <DigestDialog
          key={`digest ${opened.id}`}
          row={opened}
          state={state}
          bmo={bmo}
          changes={changes}
          onDecided={digests.changed}
          onAsk={() => {
            setAsked(NOBODY);
            setAsking(opened);
          }}
          onClose={() => setOpened(null)}
        />
      )}
      {asking && (
        <BmoSheet
          key={`summary ${asking.id}`}
          title={`Summary of ${asking.name}`}
          request={{ task: "digest-summary", element: asking.id }}
          permissions={state.permissions}
          onClose={() => setAsking(null)}
          onDone={() => wasAsked(asking.id)}
          onRefused={() => wasAsked(asking.id)}
          summaryResult={(made) => <SummaryAnswer made={made} row={asking} state={state} onDecided={changed} round={round} />}
          // One that cannot be asked about now does not end the round.
          refusedActions={() => round && <NextPart {...round} />}
          onOpenFile={(path, lines) => {
            setOpened(null);
            onOpenFile(path, lines);
          }}
        />
      )}
    </div>
  );
}

function Head({ data, mine }: { data: DigestsResponse; mine: boolean }) {
  const map = text.mapText(data);
  const waiting = text.waitingText(data.rows, mine);
  return (
    <div>
      <p data-testid="digests-head">
        <strong>{text.headText(data)}</strong>
      </p>
      {map !== null && (
        <p className="small" data-testid="digests-map">
          {map}
        </p>
      )}
      {waiting !== null && (
        <p className="small" data-testid="digests-waiting">
          <Icon name={text.SUMMARY_ICON.proposed} size={12} /> {waiting}
        </p>
      )}
    </div>
  );
}

function BuildButtons({ data, digests }: { data: DigestsResponse; digests: DigestsApi }) {
  const { building, build } = digests;
  const none = text.noneBuilt(data.rows);
  const due = none ? null : text.dueOf(data.rows);
  // Only the files of parts that are gone are left: a build of all takes them away.
  if (data.rows.length === 0 && data.gone.length === 0) return null;
  return (
    <>
      {due && (
        <button className="primary" onClick={() => void build(DUE, due.body)} aria-busy={building === DUE} {...waits(building, DUE)} data-testid="digests-build-due">
          {due.label}
        </button>
      )}
      <button className={none ? "primary" : undefined} onClick={() => void build(ALL, {})} aria-busy={building === ALL} {...waits(building, ALL)} data-testid="digests-build-all">
        {none && data.rows.length > 0 ? "Build digests" : "Build all again"}
      </button>
    </>
  );
}

/** Refused ones that show at once; the rest is folded. */
const REFUSED_FIRST = 8;

function Built({ result, rows }: { result: DigestBuildResult; rows: readonly DigestRow[] }) {
  const nameOf = (id: string): string => rows.find((r) => r.id === id)?.name ?? id;
  const refused = result.refused.map((r, i) => (
    <li key={i}>
      <strong>{nameOf(r.id)}</strong>: {r.why}
    </li>
  ));
  return (
    <div className="import-digests-built" data-testid="digests-built">
      <p>
        <strong>{text.builtText(result)}</strong>
        {result.notRead > 0 && ` ${words.filesNotRead(result.notRead)}`}
      </p>
      {refused.length > 0 && (
        <>
          <p>{words.counted(refused.length, "digest")} not built:</p>
          <ul data-testid="digests-not-built">{refused.slice(0, REFUSED_FIRST)}</ul>
          {refused.length > REFUSED_FIRST && (
            // This block is read out as a whole when it changes, and opening the fold is no news.
            <details className="import-details" aria-live="off">
              <summary>{words.count(refused.length - REFUSED_FIRST)} more</summary>
              <ul>{refused.slice(REFUSED_FIRST)}</ul>
            </details>
          )}
        </>
      )}
      {result.notes.map((n, i) => (
        <p key={i}>{n}</p>
      ))}
    </div>
  );
}

/** `can`: this person may build. `mine`: they may accept a summary. */
function List({
  rows,
  problem,
  digests,
  can,
  mine,
  used,
  onUse,
  onOpen,
}: {
  rows: readonly DigestRow[];
  /** Why dp cannot look at the code: it stands above the list. */
  problem: string | undefined;
  digests: DigestsApi;
  can: boolean;
  mine: boolean;
  used: ReadonlySet<string>;
  onUse(id: string): void;
  onOpen(row: DigestRow): void;
}) {
  const [all, setAll] = useState(false);
  const { groups, shown, more } = text.listOf(rows, all, used);
  const row = (r: DigestRow) => (
    <Row
      row={r}
      problem={problem}
      digests={digests}
      can={can}
      mine={mine}
      onUse={() => onUse(r.id)}
      onOpen={() => {
        onUse(r.id);
        onOpen(r);
      }}
    />
  );
  return (
    <>
      {more > 0 && (
        <div className="row wrap small">
          <span data-testid="digests-shown">{text.shownText(shown, rows)}</span>
          <button className="small" onClick={() => setAll(!all)} data-testid="digests-show-all">
            {all ? "Show fewer parts" : `Show all ${words.count(rows.length)} parts`}
          </button>
        </div>
      )}
      {problem === undefined && rows.some(text.cameWithProject) && (
        <p className="muted small" data-testid="digests-not-here">
          {text.NOT_HERE_SOME}
        </p>
      )}
      <ul className="import-digests-list" role="list" aria-label="Digests" data-testid="digests-list">
        {groups.map(({ container, parts }) => (
          <li key={container.id}>
            {row(container)}
            {parts.length > 0 && (
              <ul className="import-digests-parts" role="list" aria-label={`Components of ${container.name}`}>
                {parts.map((r) => (
                  <li key={r.id}>{row(r)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Row({ row, problem, digests, can, mine, onUse, onOpen }: { row: DigestRow; problem: string | undefined; digests: DigestsApi; can: boolean; mine: boolean; onUse(): void; onOpen(): void }) {
  const why = text.whyText(row, problem);
  const summary = text.summaryText(row, mine);
  const about = text.aboutText(row);
  const { building, build } = digests;
  return (
    <div className="import-digest-row" data-testid={`digest-${row.id}`} data-state={row.state}>
      <div className="import-digest-about">
        <p className="import-digest-name">
          <strong>{row.name}</strong> <StateWord state={row.state} />
        </p>
        {why && <p className="small">{why}</p>}
        {about && <p className="muted small">{about}</p>}
        {row.textProblem && (
          <p className="small" data-testid="digest-text-problem">
            <Icon name="warning" size={12} /> {row.textProblem}
          </p>
        )}
        {row.summary && (
          <p className={`import-digest-state summary ${row.summary.state}`} data-testid="digest-summary-state">
            <Icon name={text.SUMMARY_ICON[row.summary.state]} size={12} /> {summary}
          </p>
        )}
        {row.hiddenSummary && (
          <p className="small" data-testid="digest-summary-hidden">
            <Icon name="warning" size={12} /> {row.hiddenSummary.why}
          </p>
        )}
      </div>
      <div className="row">
        {row.state !== "none" && (
          <button className="small" onClick={onOpen} aria-label={`Open the digest of ${row.name}`} data-testid={`digest-open-${row.id}`}>
            Open
          </button>
        )}
        {can && (
          <button
            className="small"
            onClick={() => {
              onUse();
              void build(row.id, { ids: [row.id] });
            }}
            aria-label={text.buildName(row)}
            aria-busy={building === row.id}
            {...waits(building, row.id)}
            data-testid={`digest-build-${row.id}`}
          >
            {text.buildLabel(row)}
          </button>
        )}
      </div>
    </div>
  );
}
