/**
 * "Digests of the code" on the Import page (COD-13): where the digest of each container and component stands, building them again, and
 * reading one. Names, reasons and texts come from the model and the code: they are shown as text, and the Markdown of a digest opens nothing.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import * as words from "../../../src/shared/digestWords";
import * as text from "../common/digestsText";
import { Icon } from "../common/icons";
import { Markdown } from "../common/Markdown";
import { errorMessage } from "../common/notify";
import type { DigestsApi } from "../hooks/useDigests";
import { Modal } from "../panels/formParts";
import type { DigestBuildResult, DigestResponse, DigestRow, DigestsResponse, DigestState } from "../types";

/** The buttons above the list, for `DigestsApi.building`; a row's is its ID. */
const ALL = "all of them";
const DUE = "what is out of date";

/** `can`: this person may build. `otherVersion`: a draft or an older version is on screen, not the main model that the digests are about. */
export function ImportDigests({ digests, can, otherVersion }: { digests: DigestsApi; can: boolean; otherVersion: boolean }) {
  const { data, error, looking, building } = digests;
  const [opened, setOpened] = useState<DigestRow | null>(null);
  const [said, setSaid] = useState("");
  const look = async () => {
    setSaid("");
    const got = await digests.look();
    if (got) setSaid(got.problem ?? text.headText(got));
  };
  const nothing = data !== null && data.problem === undefined && data.rows.length === 0;
  return (
    <div className="import-digests" data-testid="digests">
      {otherVersion && <p className="small">{text.OF_MAIN}</p>}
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
      {data && data.problem === undefined && !nothing && <Head data={data} />}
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
      {data && data.problem === undefined && data.rows.length > 0 && <List rows={data.rows} digests={digests} can={can} onOpen={setOpened} />}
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
      {opened && <DigestDialog row={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

function Head({ data }: { data: DigestsResponse }) {
  const map = text.mapText(data);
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

function List({ rows, digests, can, onOpen }: { rows: readonly DigestRow[]; digests: DigestsApi; can: boolean; onOpen(row: DigestRow): void }) {
  const [all, setAll] = useState(false);
  const { groups, shown, more } = text.listOf(rows, all);
  const row = (r: DigestRow) => <Row row={r} digests={digests} can={can} onOpen={() => onOpen(r)} />;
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

function StateWord({ state }: { state: DigestState }) {
  return (
    <span className={`import-digest-state ${state}`} data-testid="digest-state">
      <Icon name={text.STATE_ICON[state]} size={12} /> {words.STATE_LABEL[state]}
    </span>
  );
}

function Row({ row, digests, can, onOpen }: { row: DigestRow; digests: DigestsApi; can: boolean; onOpen(): void }) {
  const why = text.whyText(row);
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
            onClick={() => void build(row.id, { ids: [row.id] })}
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

/** One digest with its text. What stands above the text is of the same answer, which can be newer than the list. */
function DigestDialog({ row, onClose }: { row: DigestRow; onClose(): void }) {
  const [got, setGot] = useState<DigestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const asked = new AbortController();
    api.digest(row.id, asked.signal).then(
      (r) => !asked.signal.aborted && setGot(r),
      (e: unknown) => !asked.signal.aborted && setError(errorMessage(e)),
    );
    return () => asked.abort();
  }, [row.id]);
  const about = got && text.aboutText(got);
  return (
    <Modal title={`Digest of ${row.name}`} onClose={onClose} wide testId="digest-dialog">
      {/* The first stop of the keyboard, where the focus starts: from here the arrow keys scroll a long text. */}
      <div className="import-digest-text" tabIndex={0} role="region" aria-label={`Digest of ${row.name}`} aria-busy={!got && error === null}>
        {error !== null && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {!got && error === null && <p className="muted">{text.LOOKING}</p>}
        {got && (
          <>
            <div className="import-digest-about" data-testid="digest-about">
              <p>
                <StateWord state={got.state} />
              </p>
              {got.why && <p>{got.why}</p>}
              {about && <p className="muted small">{about}</p>}
              {text.cameWithProject(got) && <p className="muted small">{text.NOT_HERE_ONE}</p>}
              {got.markdown === null && !got.why && <p>{words.TEXT_NOT_MASKED}</p>}
            </div>
            {got.markdown !== null && <Markdown text={got.markdown} links={false} data-testid="digest-markdown" />}
          </>
        )}
      </div>
      <div className="modal-actions">
        <button onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}
