/**
 * Integration credentials (SEC-06): tokens dp itself will use for other services. Values are typed
 * once and never shown again; the list shows scopes and dates, never any part of the value. BMO's settings are at the foot
 * of the page, and the whole page for a person who may change them and not see the credentials.
 */

import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { permissionWords } from "../common/permissionText";
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { GIT_TOKENS, isGitTokenProvider, lacksHost, NO_TOKEN_HOST, type GitTokenProvider } from "../../../src/shared/gitTokens";
import { api, ApiError } from "../api";
import { hostHint, hostProblem } from "../common/credentialText";
import { asksForBmo } from "../common/settingsText";
import { confirmDialog } from "../common/dialogs";
import { Icon } from "../common/icons";
import { errorMessage, notify } from "../common/notify";
import { Modal } from "../panels/formParts";
import {
  BACKUP_PASSPHRASE_MAX,
  BACKUP_PASSPHRASE_MIN,
  CREDENTIAL_PROVIDERS,
  type CredentialInfo,
  type CredentialList,
  type CredentialRestorePlan,
  type CredentialTestResult,
  type HubInfo,
} from "../types";
import { ago } from "./HomePage";
import { BmoSettings } from "./BmoSettings";
import { EmptyPage } from "../common/Empty";

const LABEL: Record<string, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  jira: "Jira",
  sonarqube: "SonarQube",
  "issue-tracker": "Issue tracker",
  observability: "Observability",
  llm: "LLM provider",
  anthropic: "Claude API",
  openai: "OpenAI API",
  ollama: "Ollama",
  "openai-compatible": "Another server that speaks the OpenAI API",
  ci: "CI",
  other: "Other",
};

const RESULT_WORD: Record<CredentialTestResult, string> = { works: "Works", refused: "Refused", unreachable: "Can't reach", locked: "Locked" };

/** How often the address asked for BMO's settings since the page opened: Settings leads to them again and again. */
function useBmoAsked(): number {
  const [asked, setAsked] = useState(() => Number(asksForBmo(window.location.hash)));
  useEffect(() => {
    const on = () => setAsked((n) => n + Number(asksForBmo(window.location.hash)));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return asked;
}

export function CredentialsPage({ hub }: { hub: HubInfo }) {
  const bmoAsked = useBmoAsked();
  const [list, setList] = useState<CredentialList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [rotating, setRotating] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    // Only someone who may manage or check credentials may ask (the server refuses anyone else).
    if (!hub.credentials) return;
    api.credentials().then(
      (l) => (setList(l), setError(null)),
      (e) => setError(errorMessage(e)),
    );
  }, [hub.credentials]);
  useEffect(() => load(), [load]);

  const projects = hub.mode === "hub" ? hub.projects.filter((p) => !p.catalog && !p.error).map((p) => ({ id: p.id, name: p.name })) : [];
  if (!hub.credentials && hub.canSetBmo)
    return (
      <div className="home" data-testid="bmo-settings-page">
        <header className="home-head">
          <div>
            <h1>BMO settings</h1>
            <p className="muted">
              {hub.mode === "hub" ? "They count for every project of this hub." : "They count for this project."} The credentials that dP has stored are not shown to you: that needs the permission{" "}
              {permissionWords("credentials")}.
            </p>
          </div>
        </header>
        <BmoSettings credentials={null} projects={projects} asked={0} />
      </div>
    );
  if (!hub.credentials) return <p className="page-pad muted">You cannot see credentials. That needs the permission {permissionWords("credentials")}.</p>;
  const manage = hub.credentials === "manage";
  if (error && !list)
    return (
      <p className="page-pad error-text">
        Could not load: {error}{" "}
        <button onClick={() => load()} data-testid="credentials-retry">
          Try again
        </button>
      </p>
    );
  if (!list) return <p className="page-pad muted">Loading…</p>;
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      notify.success(done);
      load();
      return true;
    } catch (e) {
      notify.error(errorMessage(e));
      return false;
    }
  };
  const runTest = async (name: string) => {
    setTesting(name);
    try {
      const a = await api.testCredential(name);
      setStatus((x) => ({ ...x, [name]: a.reason }));
      if (a.result === "works") notify.success(`${name}: ${a.reason}`);
      else notify.error(`${name}: ${a.reason}`);
      load();
    } catch (e) {
      const m = errorMessage(e);
      setStatus((x) => ({ ...x, [name]: m }));
      notify.error(m);
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="home" data-testid="credentials-page">
      <header className="home-head">
        <div>
          <h1>Credentials</h1>
          <p className="muted" data-testid="credentials-sealed">
            Tokens that dP uses to reach other services, such as a git host or an LLM. They are sealed: only the account that runs dP can read them
            {list.key.source === "environment" ? ", with the key from DP_SECRET_KEY" : ""}. They are never part of the model and never go into git.
          </p>
        </div>
        <span className="grow" />
        {manage && (
          <>
            <button onClick={() => setBackingUp(true)} data-testid="cred-backup">
              Back up…
            </button>
            <button onClick={() => setRestoring(true)} data-testid="cred-restore">
              Restore…
            </button>
            <button className={adding ? undefined : "primary"} onClick={() => setAdding(true)} data-testid="credential-new">
              <Icon name="plus" size={14} /> Add a credential
            </button>
          </>
        )}
      </header>

      {list.key.problem && (
        <p className="warn-note" data-testid="credentials-key-problem">
          <Icon name="warning" size={14} />
          {list.key.problem}
        </p>
      )}

      {manage && backingUp && <BackupDialog onClose={() => setBackingUp(false)} />}
      {manage && restoring && (
        <RestoreDialog
          onClose={() => setRestoring(false)}
          onDone={() => {
            setRestoring(false);
            load();
          }}
        />
      )}
      {manage && adding && <CredentialForm onCancel={() => setAdding(false)} onSave={(b) => act(() => api.addCredential(b), `Added ${b.name}.`).then((ok) => ok && setAdding(false))} />}

      {list.credentials.length === 0 ? (
        <EmptyPage title="No credentials yet" picture="keys" testId="credentials-empty">
          BMO's direct backend uses one (Claude API, OpenAI API, or another server that speaks the OpenAI API), and a push can use a git token.
        </EmptyPage>
      ) : (
        <div className="table-wrap">
          <table className="home-table" data-testid="credentials-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Provider</th>
                <th>Scopes</th>
                <th>Saved</th>
                <th>Last used</th>
                <th>Last tested</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.credentials.map((c) => (
                <tr key={c.name} data-testid={`credential-${c.name}`}>
                  <td>
                    <strong>{c.name}</strong>
                    {c.note && <div className="muted small">{c.note}</div>}
                  </td>
                  <td>
                    {LABEL[c.provider] ?? c.provider}
                    {c.legacy && <span className="muted small"> (old provider)</span>}
                    {c.locked && (
                      <>
                        {" "}
                        <span className="pill-badge err" title="Sealed with another key (DP_SECRET_KEY or dP's key file), or changed in the file. Rotate it to enter the value again.">
                          locked
                        </span>
                      </>
                    )}
                    {c.host && (
                      <div className="muted small" data-testid={`credential-host-${c.name}`}>
                        {c.host}
                      </div>
                    )}
                    {manage && lacksHost(c) && (
                      <div className="muted small" data-testid={`credential-no-host-${c.name}`}>
                        {NO_TOKEN_HOST}
                      </div>
                    )}
                  </td>
                  <td className="small">{c.scopes.join(", ") || <span className="muted">—</span>}</td>
                  <td className="muted small nowrap">{ago(c.updated)}</td>
                  <td className="muted small nowrap">{c.lastUsed ? ago(c.lastUsed) : "never"}</td>
                  <td className="small nowrap">
                    {c.lastTested ? (
                      <>
                        {RESULT_WORD[c.lastTested.result]} <span className="muted">{ago(c.lastTested.at)}</span>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                    <div className="muted small" role="status" data-testid={`cred-test-status-${c.name}`}>
                      {status[c.name] ?? ""}
                    </div>
                  </td>
                  <td className={rotating === c.name ? undefined : "nowrap"}>
                    <button className="small" onClick={() => void runTest(c.name)} disabled={testing !== null} aria-busy={testing === c.name} data-testid={`cred-test-${c.name}`}>
                      Test
                    </button>
                    {!manage ? null : rotating === c.name ? (
                      <RotateForm
                        credential={c}
                        onCancel={() => setRotating(null)}
                        onSave={(b) => act(() => api.rotateCredential(c.name, b), `Rotated ${c.name}.`).then((ok) => ok && setRotating(null))}
                      />
                    ) : (
                      <>
                        <button className="small" onClick={() => setRotating(c.name)} data-testid={`rotate-${c.name}`}>
                          Rotate
                        </button>
                        <button
                          className="small ghost icon"
                          aria-label={`Remove ${c.name}`}
                          title="Remove"
                          onClick={() =>
                            void confirmDialog({
                              title: `Remove ${c.name}?`,
                              message: "The value is deleted from this server. Revoke it at the provider too.",
                              confirmLabel: "Remove",
                              danger: true,
                            }).then((yes) => yes && act(() => api.removeCredential(c.name), `Removed ${c.name}.`))
                          }
                          data-testid={`remove-${c.name}`}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <BmoSettings credentials={list.credentials} projects={projects} asked={bmoAsked} />
    </div>
  );
}

/** The host of a git token. What is wrong with it shows once a save was `tried`, until it is right. */
function HostField({
  provider,
  has,
  value,
  tried,
  onChange,
  input,
}: {
  provider: GitTokenProvider;
  has?: string;
  value: string;
  tried: boolean;
  onChange(v: string): void;
  input: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const problem = tried ? hostProblem(value) : null;
  return (
    <div className="field">
      <label className="field">
        <span>Host</span>
        <input
          ref={input}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={GIT_TOKENS[provider].host ?? "git.example.org"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem ${id}-hint` : `${id}-hint`}
          data-testid="credential-host"
        />
      </label>
      {problem && (
        <div className="field-error" id={`${id}-problem`} role="alert" data-testid="credential-host-problem">
          {problem}
        </div>
      )}
      <span className="muted small" id={`${id}-hint`}>
        {hostHint(provider, has)}
      </span>
    </div>
  );
}

function CredentialForm({ onCancel, onSave }: { onCancel(): void; onSave(b: { name: string; provider: string; host?: string; scopes: string[]; note: string; value: string }): Promise<unknown> }) {
  const [f, setF] = useState({ name: "", provider: "anthropic", host: "", scopes: "", note: "", value: "" });
  const [tried, setTried] = useState(false);
  const hostInput = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  // One save at a time: a second Enter or click while the first is on its way would store the credential twice (or fail as a duplicate).
  const [busy, setBusy] = useState(false);
  const confirmLeave = useUnsavedGuard(useChanged(f), { scope: "page:credentials", message: "This credential is not saved.", onDiscard: onCancel });
  return (
    <form
      className="home-box cred-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const { host, ...rest } = f;
        const git = isGitTokenProvider(f.provider);
        if (git && hostProblem(host)) {
          setTried(true);
          hostInput.current?.focus();
          return;
        }
        setBusy(true);
        void onSave({
          ...rest,
          ...(git && host.trim() ? { host: host.trim() } : {}),
          name: f.name.trim(),
          scopes: f.scopes
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        }).finally(() => setBusy(false));
      }}
      data-testid="credential-form"
    >
      <div className="dec-grid">
        <label className="field">
          <span>Name</span>
          <input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="github-token" data-testid="credential-name" />
        </label>
        <label className="field">
          <span>Provider</span>
          <select value={f.provider} onChange={(e) => set("provider", e.target.value)} data-testid="credential-provider">
            {CREDENTIAL_PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {LABEL[p] ?? p}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Scopes (comma-separated)</span>
          <input value={f.scopes} onChange={(e) => set("scopes", e.target.value)} placeholder="repo, read:org" />
        </label>
      </div>
      {isGitTokenProvider(f.provider) && <HostField provider={f.provider} value={f.host} tried={tried} onChange={(v) => set("host", v)} input={hostInput} />}
      <label className="field">
        <span>What it is for</span>
        <input value={f.note} onChange={(e) => set("note", e.target.value)} placeholder="Which service it is used for" />
      </label>
      <label className="field">
        <span>Value</span>
        <input type="password" autoComplete="new-password" value={f.value} onChange={(e) => set("value", e.target.value)} data-testid="credential-value" />
        <span className="muted small">Shown once, here. After saving, no part of the value is shown again.</span>
      </label>
      <div className="row end">
        <button type="button" className="ghost" onClick={async () => (await confirmLeave()) && onCancel()}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !f.name.trim() || !f.value.trim()} aria-busy={busy} data-testid="credential-save">
          Save
        </button>
      </div>
    </form>
  );
}

function RotateForm({ credential: c, onCancel, onSave }: { credential: CredentialInfo; onCancel(): void; onSave(b: { value: string; host?: string }): Promise<unknown> }) {
  const [v, setV] = useState("");
  const [host, setHost] = useState(c.host ?? "");
  const [tried, setTried] = useState(false);
  const hostInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const confirmLeave = useUnsavedGuard(v !== "" || host !== (c.host ?? ""), { scope: "page:credentials", message: "The new value is not saved.", onDiscard: onCancel });
  const value = (
    <input type="password" autoFocus autoComplete="new-password" value={v} onChange={(e) => setV(e.target.value)} placeholder="New value" aria-label="New value" data-testid="rotate-value" />
  );
  const buttons = (
    <>
      <button type="submit" className="small" disabled={busy || !v.trim()} aria-busy={busy}>
        Save
      </button>
      <button type="button" className="small ghost" onClick={async () => (await confirmLeave()) && onCancel()}>
        Cancel
      </button>
    </>
  );
  return (
    <form
      className={isGitTokenProvider(c.provider) ? "cred-form" : "row"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.trim() || busy) return;
        if (hostProblem(host)) {
          setTried(true);
          hostInput.current?.focus();
          return;
        }
        setBusy(true);
        void onSave({ value: v, ...(host.trim() ? { host: host.trim() } : {}) }).finally(() => setBusy(false));
      }}
    >
      {isGitTokenProvider(c.provider) ? (
        <>
          <label className="field">
            <span>New value</span>
            {value}
          </label>
          <HostField provider={c.provider} has={c.host} value={host} tried={tried} onChange={setHost} input={hostInput} />
          <div className="row">{buttons}</div>
        </>
      ) : (
        <>
          {value}
          {buttons}
        </>
      )}
    </form>
  );
}

function BackupDialog({ onClose }: { onClose(): void }) {
  const [to, setTo] = useState("");
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmLeave = useUnsavedGuard(to !== "" || pass !== "" || again !== "", { scope: "page:credentials", message: "The backup is not made.", onDiscard: onClose });
  const valid = to.trim() !== "" && pass.length >= BACKUP_PASSPHRASE_MIN && pass.length <= BACKUP_PASSPHRASE_MAX && pass === again;
  return (
    <Modal title="Back up credentials" onClose={onClose} guard={confirmLeave} testId="cred-backup-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || busy) return;
          setBusy(true);
          const body = { to: to.trim(), passphrase: pass };
          setPass("");
          setAgain("");
          api.backupCredentials(body).then(
            (a) => {
              notify.success(`Saved ${a.credentials} credential${a.credentials === 1 ? "" : "s"}${a.bmoSettings ? " and the BMO settings" : ""} to ${a.path}.`);
              setTo("");
              onClose();
            },
            (err) => {
              notify.error(errorMessage(err));
              setBusy(false);
            },
          );
        }}
      >
        <label className="field">
          <span>Save to (a full path on the machine running dP)</span>
          <input autoFocus value={to} onChange={(e) => setTo(e.target.value)} data-testid="cred-backup-to" />
        </label>
        <label className="field">
          <span>Passphrase</span>
          <input
            type="password"
            autoComplete="new-password"
            minLength={BACKUP_PASSPHRASE_MIN}
            maxLength={BACKUP_PASSPHRASE_MAX}
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            data-testid="cred-backup-pass"
          />
          <span className="muted small">At least {BACKUP_PASSPHRASE_MIN} characters.</span>
        </label>
        <label className="field">
          <span>Repeat passphrase</span>
          <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} data-testid="cred-backup-again" />
          {again !== "" && pass !== again && <span className="error-text small">The passphrases differ.</span>}
        </label>
        <p className="muted small">The file holds the key and the sealed values, protected by this passphrase. It cannot be saved inside a project, a hub or a git folder.</p>
        <div className="row end">
          <button type="button" className="ghost" onClick={async () => (await confirmLeave()) && onClose()}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid || busy} aria-busy={busy} data-testid="cred-backup-save">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RestoreDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const [from, setFrom] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmLeave = useUnsavedGuard(from !== "" || pass !== "", { scope: "page:credentials", message: "The restore is not done.", onDiscard: onClose });
  const submit = async () => {
    setBusy(true);
    const body = { from: from.trim(), passphrase: pass };
    setPass("");
    try {
      let a;
      try {
        a = await api.restoreCredentials(body);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409 || !e.data) throw e;
        const plan = e.data.plan as CredentialRestorePlan;
        const confirm = e.data.confirm as string[];
        const names = [...plan.replace, ...(plan.bmoSettings === "replace" ? ["BMO settings"] : [])];
        const yes = await confirmDialog({
          title: "Replace these credentials?",
          message: `These already exist here and would be replaced: ${names.join(", ")}.`,
          confirmLabel: "Replace",
          danger: true,
        });
        if (!yes) {
          setBusy(false);
          return;
        }
        a = await api.restoreCredentials({ ...body, confirm });
      }
      const parts = [`added ${a.plan.add.length}`, `replaced ${a.plan.replace.length}`];
      if (a.plan.bmoSettings === "add" || a.plan.bmoSettings === "replace") parts.push(`BMO settings ${a.plan.bmoSettings === "add" ? "added" : "replaced"}`);
      notify.success(`Restored: ${parts.join(", ")}.${a.keyInstalled ? " The key was installed." : ""}`);
      setFrom("");
      onDone();
    } catch (e) {
      notify.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Restore credentials" onClose={onClose} guard={confirmLeave} testId="cred-restore-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && from.trim() && pass) void submit();
        }}
      >
        <label className="field">
          <span>Backup file (full path)</span>
          <input autoFocus value={from} onChange={(e) => setFrom(e.target.value)} data-testid="cred-restore-from" />
        </label>
        <label className="field">
          <span>Passphrase</span>
          <input type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} data-testid="cred-restore-pass" />
        </label>
        <div className="row end">
          <button type="button" className="ghost" onClick={async () => (await confirmLeave()) && onClose()}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!from.trim() || !pass || busy} aria-busy={busy} data-testid="cred-restore-save">
            Restore
          </button>
        </div>
      </form>
    </Modal>
  );
}
