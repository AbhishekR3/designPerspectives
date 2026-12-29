/**
 * The route part of the BMO settings (Wave 25a): which way BMO reaches an LLM and whether it is ready, "Ask again" (forget the
 * choice made on this machine), Test (`bmo.settings`), and the project's "not a secret" list (editable with `bmo.settings`).
 * The list holds key names and paths, never values.
 */

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { connectChoice, llmConnected, routeLine, setConnectChoice, switchTo } from "../common/bmoConnect";
import { errorMessage, notify } from "../common/notify";
import { settingsNeed } from "../common/visibilityText";
import type { BmoNotSecretEntry, BmoNotSecretList, BmoRouteTest, BmoStatus, CredentialTestResult } from "../types";
import { EmptyNote } from "../common/Empty";

const RESULT_WORD: Record<CredentialTestResult, string> = { works: "Works", refused: "Refused", unreachable: "Can't reach", locked: "Locked" };

export function BmoRoute({ status, projects = [] }: { status: BmoStatus; projects?: { id: string; name: string }[] }) {
  // In a hub the not-a-secret list and the handoff test belong to a project: one is picked here (no picker in a single project).
  const [project, setProject] = useState(projects[0]?.id ?? "");
  const inHub = projects.length > 0;
  const connected = llmConnected(status);
  const [, again] = useState(0);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<BmoRouteTest | { error: string } | null>(null);
  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const route = status.route === "handoff" ? "handoff" : status.route === "direct" ? "direct" : status.route === "command" ? "command" : undefined;
      // In a hub the direct and command tests are the hub's own (no project: the command runs in an empty temporary folder);
      // the handoff test is the picked project's.
      setTest(await api.bmoTest(route, inHub ? (route === "handoff" ? project : null) : undefined));
    } catch (e) {
      setTest({ error: errorMessage(e) });
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="home-box bmo-route" data-testid="bmo-route">
      <h3>How BMO reaches an LLM</h3>
      <p data-testid="bmo-route-line">
        {routeLine(status)}
        {connected && connectChoice() === "handoff" && ". In this browser you chose your own agent or chat app instead."}
      </p>
      <div className="row wrap">
        {status.canAdmin && (
          <button onClick={() => void runTest()} disabled={testing || !status.enabled} aria-busy={testing} data-testid="bmo-route-test">
            Test
          </button>
        )}
        <button
          onClick={() => {
            setConnectChoice(null);
            again((n) => n + 1);
            notify.success(connected ? "BMO uses the connected LLM in this browser." : "BMO will ask again where it needs an LLM.");
          }}
          disabled={connectChoice() === null}
          data-testid="bmo-ask-again"
        >
          Ask again
        </button>
        {/* The steps for the own agent need `bmo.run` too. In a hub the status knows no project's role. */}
        {connected && (inHub || status.canRun.ok) && connectChoice() !== "handoff" && (
          <button
            onClick={() => {
              switchTo("own");
              again((n) => n + 1);
              notify.success("BMO uses your own agent or chat app in this browser.");
            }}
            data-testid="bmo-use-own"
          >
            Use my own agent or chat app
          </button>
        )}
      </div>
      <p className="muted small">
        Ask again forgets, in this browser, that you chose your own agent or chat app or pressed Not now. BMO then uses the connected LLM; without one, the Connect an LLM card and the home line show
        again.
      </p>
      {test && (
        <p className={"error" in test ? "error-text" : "small"} role="status" data-testid="bmo-route-test-result">
          {"error" in test ? test.error : `${RESULT_WORD[test.result]}: ${test.reason}`}
        </p>
      )}
      {inHub && (
        <label className="field" data-testid="bmo-project-pick-field">
          <span>Project (the handoff test and the not-a-secret list belong to one)</span>
          <select value={project} onChange={(e) => setProject(e.target.value)} data-testid="bmo-project-pick">
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <NotSecretList canAdmin={status.canAdmin} partial={!!status.partial} project={inHub ? project : undefined} />
    </div>
  );
}

type Row = { kind: "path"; path: string; key: string } | { kind: "pattern"; pattern: string };
const toRows = (entries: BmoNotSecretEntry[]): Row[] => entries.map((e) => ("pattern" in e ? { kind: "pattern", pattern: e.pattern } : { kind: "path", path: e.path, key: e.key }));
const toEntries = (rows: Row[]): BmoNotSecretEntry[] => rows.map((r) => (r.kind === "pattern" ? { pattern: r.pattern.trim() } : { path: r.path.trim(), key: r.key.trim() }));

function NotSecretList({ canAdmin, partial, project }: { canAdmin: boolean; partial: boolean; project?: string }) {
  const [list, setList] = useState<BmoNotSecretList | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adopt = useCallback((l: BmoNotSecretList) => {
    setList(l);
    setRows(toRows(l.entries));
  }, []);
  useEffect(() => {
    setError(null);
    setSaveError(null);
    api.bmoNotSecret(project).then(adopt, (e) => setError(errorMessage(e)));
  }, [adopt, project]);
  const dirty = !!list && JSON.stringify(toEntries(rows)) !== JSON.stringify(list.entries);
  const save = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      adopt(await api.bmoNotSecretSave(toEntries(rows), project));
      notify.success("Saved the not-a-secret list.");
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const edit = (i: number, patch: Partial<{ path: string; key: string; pattern: string }>) => setRows((rs) => rs.map((r, j) => (j === i ? ({ ...r, ...patch } as Row) : r)));
  return (
    <div className="bmo-not-secret" data-testid="bmo-not-secret">
      <h4>Not a secret</h4>
      <p className="muted small">
        Values BMO hides because they look secret can be let through for this project. Entries hold key names, never values: a file path and a key name, or a key-name pattern where * stands for any
        run of characters (for example <code>*_EXAMPLE</code>). A pattern needs at least 3 characters that are not *, and may use letters, digits and _ . * - only.
      </p>
      {error && (
        <p className="muted small" data-testid="bmo-not-secret-error">
          The list is kept per project and could not be read here: {error}
        </p>
      )}
      {list && (
        <>
          <p className="muted small">
            Kept in <code data-testid="bmo-not-secret-file">{list.file}</code>.
          </p>
          {list.problem && (
            <p className="warn-note small" data-testid="bmo-not-secret-list-problem">
              The file could not be read, so it is not applied: {list.problem}
            </p>
          )}
          {rows.length === 0 && <EmptyNote>No entries: every value that looks secret is hidden.</EmptyNote>}
          <ul className="bmo-not-secret-rows">
            {rows.map((r, i) => (
              <li key={i} className="row wrap" data-testid="bmo-not-secret-row">
                {r.kind === "path" ? (
                  <>
                    <input
                      value={r.path}
                      onChange={(e) => edit(i, { path: e.target.value })}
                      placeholder="File path, e.g. src/config.ts"
                      aria-label="File path"
                      disabled={!canAdmin}
                      data-testid="bmo-ns-path"
                    />
                    <input value={r.key} onChange={(e) => edit(i, { key: e.target.value })} placeholder="Key name" aria-label="Key name" disabled={!canAdmin} data-testid="bmo-ns-key" />
                  </>
                ) : (
                  <input
                    value={r.pattern}
                    onChange={(e) => edit(i, { pattern: e.target.value })}
                    placeholder="Key-name pattern, e.g. *_EXAMPLE"
                    aria-label="Key-name pattern"
                    disabled={!canAdmin}
                    data-testid="bmo-ns-pattern"
                  />
                )}
                {canAdmin && (
                  <button className="ghost small" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label="Remove this entry" data-testid="bmo-ns-remove">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {canAdmin ? (
            <div className="row wrap">
              <button onClick={() => setRows((rs) => [...rs, { kind: "path", path: "", key: "" }])} data-testid="bmo-ns-add-path">
                Add a file and key
              </button>
              <button onClick={() => setRows((rs) => [...rs, { kind: "pattern", pattern: "" }])} data-testid="bmo-ns-add-pattern">
                Add a key-name pattern
              </button>
              <button className="primary" onClick={() => void save()} disabled={!dirty || busy} aria-busy={busy} data-testid="bmo-ns-save">
                Save the list
              </button>
            </div>
          ) : (
            <p className="muted small" data-testid="bmo-ns-readonly">
              {settingsNeed("this list", partial)}
            </p>
          )}
          {saveError && (
            <p className="error-text small" role="alert" data-testid="bmo-ns-save-error">
              {saveError}
            </p>
          )}
        </>
      )}
    </div>
  );
}
