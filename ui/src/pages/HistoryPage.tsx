/**
 * History (DRF-06): the git commits that changed the models, newest first, each with what it changed
 * in each project, and what is not committed yet. It reads git, and commits and pushes when
 * a person asks it to (DRF-07, `CommitPanel.tsx`, `PushPanel.tsx`, `RemoteDialog.tsx`).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { hasCommitBox, MAY_WAIT, mayWaitUnseen, modelChanged } from "../common/commitText";
import { pageDoes, seenInPart } from "../common/historyText";
import { errorMessage } from "../common/notify";
import { listText, showsPushLine } from "../common/pushText";
import { useColours } from "../hooks/useTheme";
import type { ChangeSummary, HistoryChange, HistoryList, HubInfo } from "../types";
import { VISIBLE_ONLY } from "../../../src/shared/hidingWords";
import { VisibleOnly } from "../common/Visibility";
import { projectLink } from "../hooks/useNavigation";
import { usePushStates } from "../hooks/usePushStates";
import { CommitPanel } from "./CommitPanel";
import { ago } from "./HomePage";
import { PushLine } from "./PushLine";
import { PushPanel } from "./PushPanel";
import { RemoteDialog } from "./RemoteDialog";
import { EmptyNote, EmptyPage } from "../common/Empty";

/** `partial`: the commit touches parts this person cannot see, so nothing to show is not the same as no change to the model. */
function Summary({ s, partial = false }: { s: ChangeSummary; partial?: boolean }) {
  const colours = useColours();
  const parts: [number, "added" | "changed" | "removed", string][] = [
    [s.added, "added", `+${s.added}`],
    [s.changed, "changed", `~${s.changed}`],
    [s.removed, "removed", `−${s.removed}`],
  ];
  const shown = parts.filter(([n]) => n);
  return (
    <span className="hist-sum">
      {shown.map(([, kind, text]) => (
        <span key={kind} style={{ color: colours.change[kind] }}>
          {text}
        </span>
      ))}
      {!shown.length && <span className="muted">{partial ? VISIBLE_ONLY : s.layout ? "layout only" : "drafts or files only"}</span>}
    </span>
  );
}

/** How many changed objects the list of a commit leaves out: the summary counts every one, the list holds the first few. */
const leftOut = (ch: HistoryChange): number => Math.max(0, ch.summary.added + ch.summary.changed + ch.summary.removed - ch.items.length);

export function HistoryPage({ hub }: { hub: HubInfo }) {
  const colours = useColours();
  const [only, setOnly] = useState<string | null>(null);
  const [data, setData] = useState<HistoryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const isHub = hub.mode === "hub";
  const name = useMemo(() => new Map(hub.projects.map((p) => [p.id, p.name])), [hub]);
  const pr = (id: string) => (isHub ? id : null);

  // The project whose commit panel is open.
  const [committing, setCommitting] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasCommitting = useRef(false);
  // The panel gives the focus back to its button; after a commit that button may be gone, so the heading takes it.
  useEffect(() => {
    if (wasCommitting.current && committing === null && document.activeElement === document.body) heading.current?.focus();
    wasCommitting.current = committing !== null;
  }, [committing]);

  // The project whose Push or remote dialog is open.
  const [pushing, setPushing] = useState<string | null>(null);
  const [remote, setRemote] = useState<{ project: string; address: string } | null>(null);
  const dialog = pushing !== null || remote !== null;
  const opener = useRef<Element | null>(null);

  // The latest request wins: a reload after a commit must not be overtaken by an older one.
  const asked = useRef(0);
  // A dialog that was closed can ask for a reload later, when another project is chosen: it is always of the one shown now.
  const onlyNow = useRef(only);
  const load = useCallback(() => {
    const n = ++asked.current;
    api.history(isHub ? onlyNow.current : null).then(
      (h) => n === asked.current && (setData(h), setError(null)),
      (e) => n === asked.current && setError(errorMessage(e)),
    );
  }, [isHub]);
  useEffect(() => {
    onlyNow.current = only;
    setData(null);
    load();
  }, [load, only]);

  const states = usePushStates(data, isHub);
  const mayPush = useMemo(() => new Set([...states].filter(([, x]) => x.state?.can && x.state.refused?.code !== "several").map(([id]) => id)), [states]);
  const remoteState = remote && states.get(remote.project)?.state;
  // The button that opened a dialog can go away with what the dialog did, also a while after it closed: then the heading takes the focus.
  useEffect(() => {
    if (dialog || !opener.current || opener.current.isConnected) return;
    opener.current = null;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [dialog, data, states]);

  const noGit = (data?.projects ?? []).filter((p) => !p.git).map((p) => name.get(p.project) ?? p.project);

  return (
    <div className="home" data-testid="history-page">
      <header className="home-head">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            History
          </h1>
          <p className="muted">
            Commits that changed the model{isHub ? "s" : ""}, and what each one changed. {pageDoes(data?.projects ?? [], mayPush)}
          </p>
        </div>
      </header>
      {isHub && (
        <div className="dec-chips" role="group" aria-label="Project">
          <button className={`tiny${only === null ? " on" : ""}`} onClick={() => setOnly(null)}>
            Every project
          </button>
          {hub.projects.map((p) => (
            <button key={p.id} className={`tiny${only === p.id ? " on" : ""}`} onClick={() => setOnly(p.id)} data-testid={`history-filter-${p.id}`}>
              {p.name}
            </button>
          ))}
        </div>
      )}
      {error && <p className="error-text">Could not load the history: {error}</p>}
      {!data && !error && <p className="muted">Reading git…</p>}
      {data && (
        <>
          {noGit.length > 0 &&
            (noGit.length === data.projects.length ? (
              <EmptyPage title="No history yet" picture="history" testId="history-no-git">
                <NoGit names={noGit} />
              </EmptyPage>
            ) : (
              <EmptyNote testId="history-no-git">
                <NoGit names={noGit} />
              </EmptyNote>
            ))}
          {data.projects.map((p) => {
            const changed = modelChanged(p);
            const mayCommit = p.git && p.mayCommit;
            const commitPart = hasCommitBox(p, data.projects.length === 1);
            const load = p.git ? states.get(p.project) : undefined;
            const pushPart =
              !!load &&
              (!load.state ||
                showsPushLine(
                  p.project,
                  load.state,
                  data.projects.map((d) => d.project),
                ));
            if (!commitPart && !pushPart) return null;
            const title = name.get(p.project) ?? p.project;
            const label = isHub ? `${title}: ` : "";
            // One push for a repository that holds several projects: the line names them all.
            const inside = load?.state?.repository?.projects ?? [];
            const several = data.projects.length > 1 && inside.length > 1;
            const pushName = isHub ? (several ? listText(inside.map((id) => name.get(id) ?? id)) : title) : "";
            const also = data.projects.length === 1 ? listText(inside.filter((id) => id !== p.project).map((id) => name.get(id) ?? id)) : "";
            return (
              <div key={p.project} className="home-box hist-pending" data-testid={changed ? `uncommitted-${p.project}` : commitPart ? `gitcommit-box-${p.project}` : `push-box-${p.project}`}>
                {commitPart && (
                  <>
                    {changed ? (
                      <span>
                        <strong>{label}not committed yet</strong> <Summary s={p.uncommitted!} /> <VisibleOnly on={!!p.partial} testId={`uncommitted-visible-only-${p.project}`} />
                      </span>
                    ) : p.noCommitYet ? (
                      <span>
                        <strong>{label}nothing committed yet.</strong> The first commit holds the model as it is now.
                      </span>
                    ) : (
                      <span>{label}No model changes to show. Comments or drafts may still be waiting.</span>
                    )}
                    <span className="hist-pending-actions">
                      {changed && <a href={projectLink(pr(p.project), { compare: "ref:HEAD" })}>See the changes on the diagrams →</a>}
                      {mayCommit && (
                        <button type="button" onClick={() => setCommitting(p.project)} aria-haspopup="dialog" data-testid={`gitcommit-open-${p.project}`}>
                          Commit…<span className="sr-only">{isHub ? ` ${title}` : ""}</span>
                        </button>
                      )}
                    </span>
                  </>
                )}
                {pushPart && (
                  <PushLine
                    project={p.project}
                    label={pushName}
                    name={pushName}
                    also={also}
                    load={load}
                    onPush={() => {
                      opener.current = document.activeElement;
                      setPushing(p.project);
                    }}
                    onRemote={(address) => {
                      opener.current = document.activeElement;
                      setRemote({ project: p.project, address });
                    }}
                  />
                )}
              </div>
            );
          })}
          {mayWaitUnseen(data.projects) && (
            <p className="muted small" data-testid="history-may-wait">
              {MAY_WAIT}
            </p>
          )}
          {data.commits.length === 0 && data.projects.some((p) => p.git) && <EmptyNote>No commit has changed the model yet.</EmptyNote>}
          <ol className="hist" data-testid="history-list">
            {data.commits.map((c) => (
              <li key={c.sha} className="hist-item" data-testid={`commit-${c.sha.slice(0, 7)}`}>
                <button className="hist-head" onClick={() => setOpen(open === c.sha ? null : c.sha)} aria-expanded={open === c.sha}>
                  <span className="hist-subject">{c.subject}</span>
                  <span className="muted small">
                    {c.author} · {ago(c.date)} · <code>{c.sha.slice(0, 7)}</code>
                  </span>
                  <span className="hist-projects">
                    {c.changes.map((ch) => (
                      <span key={ch.project} className="hist-proj">
                        {isHub && <span className="muted small">{name.get(ch.project) ?? ch.project} </span>}
                        <Summary s={ch.summary} partial={seenInPart(c, ch.project, data.projects)} />
                      </span>
                    ))}
                  </span>
                </button>
                {open === c.sha && (
                  <div className="hist-body">
                    {c.changes.map((ch) => (
                      <div key={ch.project}>
                        {isHub && <h3>{name.get(ch.project) ?? ch.project}</h3>}
                        {ch.items.length ? (
                          <ul>
                            {ch.items.map((it, i) => (
                              <li key={i}>
                                <span className="dot" style={{ background: colours.change[it.change] }} /> {it.name} <span className="muted small">{it.type}</span>
                              </li>
                            ))}
                            {leftOut(ch) > 0 && (
                              <li className="muted" data-testid={`history-more-${ch.project}`}>
                                and {leftOut(ch)} more
                              </li>
                            )}
                          </ul>
                        ) : (
                          <p className="muted small">
                            {seenInPart(c, ch.project, data.projects) ? "No change in the parts you can see." : "No change to the main model (drafts, layout or other files)."}
                          </p>
                        )}
                        <a href={projectLink(pr(ch.project), { model: `ref:${c.sha}`, compare: ch.parent ? `ref:${ch.parent}` : undefined })} data-testid={`open-commit-${c.sha.slice(0, 7)}`}>
                          Open this version{ch.parent ? ", compared with the one before" : ""} →
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {committing !== null && <CommitPanel project={pr(committing)} name={isHub ? (name.get(committing) ?? committing) : null} onCommitted={load} onClose={() => setCommitting(null)} />}
      {pushing !== null && <PushPanel project={pr(pushing)} name={isHub ? (name.get(pushing) ?? pushing) : null} line={states.get(pushing)?.state} onChanged={load} onClose={() => setPushing(null)} />}
      {remote && remoteState && (
        <RemoteDialog
          project={pr(remote.project)}
          name={isHub ? (name.get(remote.project) ?? remote.project) : null}
          state={remoteState}
          address={remote.address}
          onSaved={load}
          onClose={() => setRemote(null)}
        />
      )}
    </div>
  );
}

/** Projects with no git repository: no history, and how to start one. Nothing is wrong with them, so it is no warning. */
const NoGit = ({ names }: { names: string[] }) => (
  <>
    {names.join(", ")} {names.length === 1 ? "is" : "are"} not in a git repository: there is no history to show. Run <code>git init</code> and commit to start one.
  </>
);
