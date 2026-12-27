/**
 * "Digests of the code" on the Import page (COD-13): where the digest of each container and component stands, building them again, reading one
 * (`ImportDigest.tsx`), and asking BMO for summaries, one part at a time. Names and reasons come from the model and the code: they are shown as text.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as words from "../../../src/shared/digestWords";
import { BmoSheet } from "../common/BmoSheet";
import * as text from "../common/digestsText";
import { Icon } from "../common/icons";
import type { DigestsApi } from "../hooks/useDigests";
import type { AppState, BmoStatus, DigestBuildResult, DigestRow, DigestsResponse } from "../types";
import { DigestDialog, NextButton, StateWord, SummaryAnswer } from "./ImportDigest";
import { canDecideSummary } from "./importPermissions";
import type { OpenFile } from "./InterviewFields";

/** The buttons above the list, for `DigestsApi.building`; a row's is its ID. */
const ALL = "all of them";
const DUE = "what is out of date";

const NOBODY: ReadonlySet<string> = new Set();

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
  const [said, setSaid] = useState("");
  const look = async () => {
    setSaid("");
    const got = await digests.look();
    if (got) setSaid(got.problem ?? text.headText(got));
  };
  /** The summary of the part in the sheet is another one: so is the list, and the dialog below the sheet. */
  const changed = () => {
    digests.changed();
    setChanges((n) => n + 1);
  };
  // Only for who may keep a summary: for anybody else each part would be the next one for ever.
  const next = asking && can ? text.nextToAsk(data?.rows ?? [], asking.id, asked) : undefined;
  const goOn = (row: DigestRow) => {
    // Closed first, so that the focus is back in the list for when the next sheet closes.
    flushSync(() => {
      setAsking(null);
      setOpened(null);
    });
    setAsking(row);
  };
  const nothing = data !== null && data.problem === undefined && data.rows.length === 0;
  return (
    <div className="import-digests" data-testid="digests">
      {state.model.ref !== "main" && <p className="small">{text.OF_MAIN}</p>}
      {error !== null && (
        <p className="error-text" role="alert" data-testid="digests-error">
          dp could not look at the digests: {error}
        </p>
      )}
      {!data && error === null && (
        <p className="muted" role="status" data-testid="digests-looking">
          {text.LOOKING}
        </p>
      )}
      {data && data.problem === undefined && !nothing && <Head data={data} mine={mine} />}
      <div className="row wrap">
        {can && data && data.problem === undefined && <BuildButtons data={data} digests={digests} />}
        {(data || error !== null) && (
          <button onClick={() => void look()} aria-busy={looking && building === null} data-testid="digests-look">
            Look again
          </button>
        )}
      </div>
      <p className="visually-hidden" role="status" data-testid="digests-said">
        {said}
      </p>
      <div role="status" data-testid="digests-result">
        {building !== null && !digests.built && <p className="small">{text.BUILDING}</p>}
        {digests.built && <Built result={digests.built} rows={data?.rows ?? []} />}
      </div>
      {digests.refused !== null && (
        <p className="error-text" role="alert" data-testid="digests-refused">
          {digests.refused}
        </p>
      )}
      {data?.problem !== undefined && <p data-testid="digests-problem">{data.problem}</p>}
      {nothing && <p data-testid="digests-problem">{words.NO_PARTS}</p>}
      {data && data.problem === undefined && data.rows.length > 0 && <List rows={data.rows} digests={digests} can={can} mine={mine} used={used} onUse={use} onOpen={setOpened} />}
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
          onDone={(r) => {
            setAsked((ids) => new Set([...ids, asking.id]));
            if (r.output === "text" && r.summary?.hash !== undefined) changed();
          }}
          summaryResult={(made) => <SummaryAnswer made={made} row={asking} state={state} onDecided={changed} next={next} onNext={goOn} />}
          // One that cannot be asked about now does not end the round.
          refusedActions={() =>
            next && (
              <div className="row wrap">
                <NextButton next={next.row} onNext={goOn} />
              </div>
            )
          }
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
  const all = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  const none = text.noneBuilt(data.rows);
  const due = none ? null : text.dueOf(data.rows);
  const gone = due === null;
  // With everything up to date its button goes: who pressed it goes on at the one beside it.
  useLayoutEffect(() => {
    if (!gone || !pressed.current) return;
    pressed.current = false;
    if (!document.activeElement || document.activeElement === document.body) all.current?.focus();
  }, [gone]);
  // Only the files of parts that are gone are left: a build of all takes them away.
  if (data.rows.length === 0 && data.gone.length === 0) return null;
  return (
    <>
      {due && (
        <button
          className="primary"
          onClick={() => {
            pressed.current = true;
            void build(DUE, due.body);
          }}
          aria-busy={building === DUE}
          aria-disabled={(building !== null && building !== DUE) || undefined}
          data-testid="digests-build-due"
        >
          {due.label}
        </button>
      )}
      <button
        className={none ? "primary" : undefined}
        ref={all}
        onClick={() => void build(ALL, {})}
        aria-busy={building === ALL}
        aria-disabled={(building !== null && building !== ALL) || undefined}
        data-testid="digests-build-all"
      >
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
            <details className="import-details">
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
  digests,
  can,
  mine,
  used,
  onUse,
  onOpen,
}: {
  rows: readonly DigestRow[];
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
      {rows.some(text.cameWithProject) && (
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

function Row({ row, digests, can, mine, onUse, onOpen }: { row: DigestRow; digests: DigestsApi; can: boolean; mine: boolean; onUse(): void; onOpen(): void }) {
  const why = text.whyText(row);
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
        {row.summary && (
          <p className={`import-digest-state summary ${row.summary.state}`} data-testid="digest-summary-state">
            <Icon name={text.SUMMARY_ICON[row.summary.state]} size={12} /> {summary}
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
            aria-disabled={(building !== null && building !== row.id) || undefined}
            data-testid={`digest-build-${row.id}`}
          >
            {text.buildLabel(row)}
          </button>
        )}
      </div>
    </div>
  );
}
