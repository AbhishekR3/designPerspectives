/**
 * The People tab (SEC-04, SEC-05): rows are people, columns are projects (one column in a single project), each cell the
 * person's role there. Every change shows its words first (`accessChange`, `hubChangeLines`) and is sent only after Apply.
 * A generated one-time password lives only in the dialog that shows it and is dropped when the dialog closes.
 */

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { roleCannotSee } from "../../../src/shared/hidingWords";
import { PERMISSION_INFO } from "../../../src/shared/permissions";
import { accessChange, HUB_LABEL, hubChangeLines, whatCanDo, type RoleLabel } from "../../../src/shared/roleWords";
import { api } from "../api";
import { confirmDialog } from "../common/dialogs";
import { CopyButton } from "../common/CopyButton";
import { errorMessage, notify } from "../common/notify";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { HeldList, WhatCanDoDialog } from "../common/WhatCanDo";
import { Modal } from "../panels/formParts";
import { HUB_PERMISSIONS, type HubInfo, type HubPermission, type PeopleList, type PeopleProject, type Person } from "../types";

const NONE = "none";
const DEFAULT = "default";
/** "Default" in a project made with "Only people I add": a person without a role of their own there has no access. */
const ONLY_ADDED_DEFAULT = "Default (no access: only people added)";

/** Text with `code` spans (the words of roleWords.ts mark permission names with backticks). */
export function Words({ text }: { text: string }) {
  return <>{text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <span key={i}>{part}</span>))}</>;
}

/** A list of changes in words, with Apply and Cancel; a refusal from the server is shown in the dialog. */
export function ConfirmChange({
  title,
  lines,
  applyLabel = "Apply",
  onApply,
  onCancel,
  note,
}: {
  title: string;
  lines: string[];
  applyLabel?: string;
  onApply(): Promise<void>;
  onCancel(): void;
  note?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const apply = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onApply();
    } catch (e) {
      setErr(errorMessage(e));
      notify.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={title} onClose={onCancel} testId="people-confirm">
      <ul className="change-lines" data-testid="people-confirm-lines">
        {lines.map((l, i) => (
          <li key={i}>
            <Words text={l} />
          </li>
        ))}
      </ul>
      <p className="muted small">{note ?? "A change takes effect on the person's next request."}</p>
      {err && (
        <div className="dialog-error" role="alert" data-testid="people-confirm-error">
          {err}
        </div>
      )}
      <div className="modal-actions">
        <button onClick={onCancel} data-testid="people-confirm-cancel">
          Cancel
        </button>
        <button className="primary" onClick={() => void apply()} disabled={busy} data-autofocus data-testid="people-confirm-apply">
          {applyLabel}
        </button>
      </div>
    </Modal>
  );
}

/** The role's name in a project column; "No access" for none, the quoted id for one the project does not define. */
const roleLabel = (id: string, col: PeopleProject): string => (id === NONE ? "No access" : (col.roles.find((r) => r.id === id)?.name ?? `"${id}"`));
const colKey = (col: PeopleProject) => col.id ?? "";

const hubText = (h: HubPermission): string => PERMISSION_INFO.find((p) => p.name === h)?.text ?? "";

/** The role ids and names the columns define, each id once (for the column "Role"). */
function allRoles(cols: readonly PeopleProject[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const c of cols) for (const r of c.roles) if (!seen.has(r.id)) seen.set(r.id, r.name);
  return [...seen].map(([id, name]) => ({ id, name }));
}

interface Secret {
  name: string;
  password: string;
  why: string;
  /** Of an account that was just made. */
  added?: boolean;
}

export function PeopleTab({ hub, list, reload }: { hub: HubInfo; list: PeopleList; reload(): Promise<void> }) {
  const [pending, setPending] = useState<{ title: string; lines: string[]; apply(): Promise<void> } | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const closeSecret = () => {
    const added = secret?.added;
    flushSync(() => setSecret(null));
    // The dialog gives the focus back to what had it: after "Add person" that was a button of a form that is gone.
    if (added && document.activeElement === document.body) addButton.current?.focus();
  };
  const [adding, setAdding] = useState(false);
  const [can, setCan] = useState<Person | null>(null);
  const [error, setError] = useState<string | null>(null);
  const defs = useRef(new Map<string, RoleLabel[]>());
  const single = hub.mode === "single";
  const canChange = !hub.readOnly;

  if (!list.signIn) return <SignInOff />;

  /** The project's role definitions with their permissions (for the gains and losses in words); the names only when they cannot be read. */
  const roleDefs = async (col: PeopleProject): Promise<RoleLabel[]> => {
    const k = colKey(col);
    const known = defs.current.get(k);
    if (known) return known;
    try {
      const info = await api.roles(col.id);
      defs.current.set(k, info.roles);
      return info.roles;
    } catch {
      return col.roles;
    }
  };

  const fail = (e: unknown) => {
    const m = errorMessage(e);
    setError(m);
    notify.error(m);
  };
  const done = async (message: string) => {
    setPending(null);
    setError(null);
    notify.success(message);
    await reload();
  };

  const changeCell = async (p: Person, col: PeopleProject, choice: string) => {
    // "Default" in a project made with "Only people I add" is no access, not their role everywhere (as on the server).
    const to = choice === DEFAULT ? (col.onlyPeopleIAdd ? NONE : p.role) : choice;
    const here = p.access[list.projects.indexOf(col)];
    const from = here.role;
    const roles = await roleDefs(col);
    const where = single ? null : col.name;
    const ch = to === null ? null : accessChange(p.name, from, to, roles, where);
    const lines =
      ch?.lines ??
      (choice === DEFAULT && col.onlyPeopleIAdd
        ? [`${p.name}: no role of their own${where ? ` in ${where}` : ""}, where only people added have access (no change in what they can do).`]
        : choice === DEFAULT
          ? [`${p.name}: Default${where ? ` in ${where}` : ""}, which is the role they have on the hub${to === null ? "." : " (no change in what they can do)."}`]
          : [`${p.name}: ${roleLabel(choice, col)}${where ? ` in ${where}` : ""} (no change in what they can do).`]);
    setPending({
      title: "Change access",
      lines,
      apply: async () => {
        await api.changePersonRole(p.name, single ? { role: choice } : { project: col.id!, role: choice });
        await done(`${p.name}: access changed.`);
      },
    });
  };

  const changeEverywhere = (p: Person, role: string) => {
    if (role === p.role) return;
    const roleName = (id: string | null) => allRoles(list.projects).find((r) => r.id === id)?.name ?? `"${id}"`;
    setPending({
      title: "Change the role",
      lines: [
        `${p.name}: ${roleName(p.role)} to ${roleName(role)} in every project where they have no role of their own${list.projects.some((c) => c.onlyPeopleIAdd) ? ", except where only people added have access" : ""}.`,
      ],
      apply: async () => {
        await api.changePersonRole(p.name, { everywhere: role });
        await done(`${p.name}: role changed.`);
      },
    });
  };

  const toggleHub = (p: Person, perm: HubPermission, on: boolean) => {
    const before = p.hub ?? [];
    const after = on ? [...before, perm] : before.filter((x) => x !== perm);
    setPending({
      title: "Change hub permissions",
      lines: hubChangeLines(p.name, before, after),
      apply: async () => {
        await api.setPersonHub(p.name, after);
        await done(`${p.name}: hub permissions changed.`);
      },
    });
  };

  const reset = async (p: Person) => {
    const ok = await confirmDialog({
      title: `Reset the password of ${p.name}?`,
      message: `${p.name} is signed out on their next request and needs the new one-time password, shown once.`,
      confirmLabel: "Reset password",
      danger: true,
    });
    if (!ok) return;
    try {
      const a = await api.resetPassword(p.name);
      setSecret({ name: a.person.name, password: a.password, why: "A new password was made." });
      await reload();
    } catch (e) {
      fail(e);
    }
  };

  const remove = async (p: Person) => {
    const ok = await confirmDialog({
      title: `Remove ${p.name}?`,
      message: `${p.name}'s account and their stored BMO conversations${single ? "" : " in every project of this hub"} are deleted, and their sessions end on their next request.`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.removePerson(p.name);
      notify.success(`${p.name} was removed.`);
      setError(null);
      await reload();
    } catch (e) {
      fail(e);
    }
  };

  const hubCols = list.hubAdmin;
  return (
    <div className="people-tab" data-testid="people-tab">
      <div className="row people-actions">
        <p className="muted grow">
          {single
            ? "Each person holds one role in this project."
            : "Each cell is the person's role in that project; Default is the one they have on the hub. Only the projects you can manage are shown."}{" "}
          A change takes effect on the person's next request.
        </p>
        {list.hubAdmin && canChange && (
          <button ref={addButton} className="primary" onClick={() => setAdding(true)} data-testid="person-add">
            Add person
          </button>
        )}
      </div>
      {error && (
        <p className="error-text" role="alert" data-testid="people-error">
          {error}
        </p>
      )}
      <div className="grid-scroll">
        <table className="people-grid" data-testid="people-grid">
          <thead>
            <tr>
              <th scope="col">Person</th>
              {hubCols && !single && (
                <th scope="col" title="On the hub: in every project where the person has no role of their own">
                  Role
                </th>
              )}
              {list.projects.map((c) => (
                <th scope="col" key={colKey(c)} data-testid={`people-col-${c.id ?? "single"}`}>
                  {c.name}
                  {!c.canManage && <span className="muted small"> (view only)</span>}
                </th>
              ))}
              {hubCols &&
                HUB_PERMISSIONS.map((h) => (
                  <th scope="col" key={h} className="hub-col" title={`A hub permission (${h}), held by the person directly: ${hubText(h)}`}>
                    {HUB_LABEL[h]}
                  </th>
                ))}
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.people.map((p) => (
              <tr key={p.name} data-testid={`person-row-${p.name}`}>
                <th scope="row">{p.name}</th>
                {hubCols && !single && (
                  <td>
                    <select aria-label={`${p.name}: role`} value={p.role ?? ""} disabled={!canChange} onChange={(e) => changeEverywhere(p, e.target.value)} data-testid={`person-everywhere-${p.name}`}>
                      {p.role && !allRoles(list.projects).some((r) => r.id === p.role) && <option value={p.role}>{`"${p.role}"`}</option>}
                      {allRoles(list.projects).map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </td>
                )}
                {list.projects.map((col, i) => (
                  <td key={colKey(col)}>
                    <Cell
                      person={p}
                      col={col}
                      access={p.access[i]}
                      single={single}
                      shownRole={hubCols && !single ? (allRoles(list.projects).find((r) => r.id === p.role)?.name ?? null) : null}
                      editable={canChange && col.canManage}
                      onChange={(c) => void changeCell(p, col, c)}
                    />
                  </td>
                ))}
                {hubCols &&
                  HUB_PERMISSIONS.map((h) => (
                    <td key={h} className="center">
                      <input
                        type="checkbox"
                        aria-label={`${p.name}: ${HUB_LABEL[h]}`}
                        checked={!!p.hub?.includes(h)}
                        disabled={!canChange}
                        onChange={(e) => toggleHub(p, h, e.target.checked)}
                        data-testid={`hubperm-${p.name}-${h}`}
                      />
                    </td>
                  ))}
                <td className="row-actions">
                  <button className="ghost" onClick={() => setCan(p)} data-testid={`person-can-${p.name}`}>
                    What can {p.name} do here?
                  </button>
                  {list.hubAdmin && canChange && (
                    <>
                      <button className="ghost" onClick={() => void reset(p)} data-testid={`person-reset-${p.name}`}>
                        Reset password
                      </button>
                      <button className="ghost danger-text" onClick={() => void remove(p)} data-testid={`person-remove-${p.name}`}>
                        Remove
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small" data-testid="people-guard-note">
        Every project keeps at least one person who can manage it.{list.hubAdmin ? " The hub keeps at least one person who can run it." : ""}
      </p>
      {pending && <ConfirmChange title={pending.title} lines={pending.lines} onApply={pending.apply} onCancel={() => setPending(null)} />}
      {adding && (
        <AddPersonDialog
          list={list}
          single={single}
          onClose={() => setAdding(false)}
          onAdded={(a) => {
            setAdding(false);
            setSecret({ name: a.person.name, password: a.password, why: "The account was made.", added: true });
            void reload();
          }}
        />
      )}
      {secret && <PasswordDialog secret={secret} onClose={closeSecret} />}
      {can && <CanDialog hub={hub} list={list} person={can} onClose={() => setCan(null)} />}
    </div>
  );
}

/** "Default" in the menu of a project: with the role's name only where the column "Role" does not say it, or this project calls it by another. */
function defaultText(person: Person, col: PeopleProject, access: Person["access"][number], shownRole: string | null): string {
  if (col.onlyPeopleIAdd) return ONLY_ADDED_DEFAULT;
  if (person.role && !col.roles.some((r) => r.id === person.role)) return `Default (no access: ${roleLabel(person.role, col)} is no role here)`;
  // Somebody who does not run the hub is not told the role of a person who has another one here.
  const here = person.role ? roleLabel(person.role, col) : access.own ? null : access.roleName;
  return here && here !== shownRole ? `Default (${here})` : "Default";
}

function Cell({
  person,
  col,
  access,
  single,
  shownRole,
  editable,
  onChange,
}: {
  person: Person;
  col: PeopleProject;
  access: Person["access"][number];
  single: boolean;
  /** The name that the column "Role" shows for this person; null without that column. */
  shownRole: string | null;
  editable: boolean;
  onChange(choice: string): void;
}) {
  const known = access.role === NONE || col.roles.some((r) => r.id === access.role);
  const value = single || access.own ? access.role : DEFAULT;
  const label = `${person.name} in ${col.name}`;
  const unknown = !known;
  const testId = `cell-${person.name}-${col.id ?? "single"}`;
  const viewText = access.role === NONE ? "No access" : (access.roleName ?? `Unknown role "${access.role}": no access`);
  if (!editable)
    return (
      <span className={unknown ? "warn-text" : undefined} data-testid={testId}>
        {viewText}
        {!single && !access.own && <span className="muted small"> (default)</span>}
      </span>
    );
  return (
    <>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={unknown || undefined} data-testid={testId}>
        {!single && <option value={DEFAULT}>{defaultText(person, col, access, shownRole)}</option>}
        {col.roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
        {!single && <option value={NONE}>No access</option>}
        {unknown && (single || access.own) && (
          <option value={access.role} disabled>
            {`Unknown role "${access.role}": no access`}
          </option>
        )}
      </select>
      {unknown && (
        <span className="warn-text small" data-testid={`${testId}-unknown`}>
          {` Unknown role "${access.role}": no access`}
        </span>
      )}
    </>
  );
}

function SignInOff() {
  return (
    <div className="people-off" data-testid="people-signin-off">
      <p>
        Sign-in is off on this server, so there are no accounts and everyone who reaches it can do everything. People and their roles can be set up once sign-in is turned on. The Roles tab works now:
        roles can be prepared before.
      </p>
      <p>To turn sign-in on, run this on the server (this page does not turn it on, because a wrong setting could lock you out of a remote server):</p>
      <p className="row">
        <code data-testid="people-init-command">dp users init</code>
        <CopyButton text="dp users init" label="Copy" testId="people-init-copy" />
      </p>
    </div>
  );
}

function AddPersonDialog({ list, single, onClose, onAdded }: { list: PeopleList; single: boolean; onClose(): void; onAdded(a: Awaited<ReturnType<typeof api.addPerson>>): void }) {
  const roles = allRoles(list.projects);
  const [name, setName] = useState("");
  const [role, setRole] = useState(roles[roles.length > 1 ? 1 : 0]?.id ?? "");
  const [perProject, setPerProject] = useState<Record<string, string>>({});
  const [hubPerms, setHubPerms] = useState<HubPermission[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const confirmLeave = useUnsavedGuard(useChanged({ name, role, perProject, hubPerms }), { scope: "dialog", message: "The person is not added.", onDiscard: onClose });
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const projects = Object.fromEntries(Object.entries(perProject).filter(([, r]) => r !== DEFAULT));
      const a = await api.addPerson({ name: name.trim(), role, ...(!single && Object.keys(projects).length ? { projects } : {}), hub: hubPerms });
      onAdded(a);
    } catch (e) {
      setErr(errorMessage(e));
      notify.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Add person" onClose={onClose} guard={confirmLeave} testId="person-add-dialog">
      <form
        className="dec-new"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input data-autofocus value={name} onChange={(e) => setName(e.target.value)} data-testid="person-add-name" />
        </label>
        <label className="field">
          <span>{single ? "Role in this project" : "Role"}</span>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            // Else its name is the label with the hint in it, and the hint is read twice.
            aria-label={single ? undefined : "Role"}
            aria-describedby={single ? undefined : "person-add-role-hint"}
            data-testid="person-add-role"
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {!single && (
            <span className="muted small" id="person-add-role-hint">
              For every project that says Default below.
            </span>
          )}
        </label>
        {!single &&
          list.projects.map((c) => (
            <label className="field" key={colKey(c)}>
              <span>In {c.name}</span>
              <select value={perProject[colKey(c)] ?? DEFAULT} onChange={(e) => setPerProject({ ...perProject, [colKey(c)]: e.target.value })} data-testid={`person-add-project-${c.id}`}>
                <option value={DEFAULT}>{c.onlyPeopleIAdd ? ONLY_ADDED_DEFAULT : "Default"}</option>
                {c.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
                <option value={NONE}>No access</option>
              </select>
            </label>
          ))}
        <fieldset className="field" aria-labelledby="person-add-hub">
          <span id="person-add-hub">Hub permissions</span>
          {HUB_PERMISSIONS.map((h) => (
            <label className="check" key={h}>
              <input
                type="checkbox"
                checked={hubPerms.includes(h)}
                onChange={(e) => setHubPerms(e.target.checked ? [...hubPerms, h] : hubPerms.filter((x) => x !== h))}
                data-testid={`person-add-hub-${h}`}
              />
              {HUB_LABEL[h]}
              <span className="muted small">{hubText(h)}</span>
            </label>
          ))}
        </fieldset>
        <p className="muted small">A one-time password is made and shown once.</p>
        {err && (
          <div className="dialog-error" role="alert" data-testid="person-add-error">
            {err}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" onClick={() => void confirmLeave().then((ok) => ok && onClose())}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy || !name.trim() || !role} data-testid="person-add-submit">
            Add person
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The generated password: shown here and nowhere else, never stored or logged; gone when this closes. */
function PasswordDialog({ secret, onClose }: { secret: Secret; onClose(): void }) {
  return (
    <Modal title={`One-time password for ${secret.name}`} onClose={onClose} testId="one-time-password-dialog">
      <p>{secret.why}</p>
      <p className="row">
        <code className="one-time-password" data-testid="one-time-password">
          {secret.password}
        </code>
        <CopyButton text={secret.password} label="Copy" testId="one-time-password-copy" />
      </p>
      <p className="warn-note" data-testid="one-time-password-note">
        Shown only now. designPerspectives keeps only a hash and cannot show it again. Copy it and give it to {secret.name} over a safe channel.
      </p>
      <div className="modal-actions">
        <button className="primary" onClick={onClose} data-autofocus data-testid="one-time-password-close">
          I have copied it
        </button>
      </div>
    </Modal>
  );
}

function CanDialog({ hub, list, person, onClose }: { hub: HubInfo; list: PeopleList; person: Person; onClose(): void }) {
  const [i, setI] = useState(0);
  const [roles, setRoles] = useState<Map<number, Awaited<ReturnType<typeof api.roles>>["roles"] | string>>(new Map());
  const col = list.projects[i];
  const got = roles.get(i);
  useEffect(() => {
    if (!col) return;
    let live = true;
    api.roles(col.id).then(
      (r) => live && setRoles((m) => new Map(m).set(i, r.roles)),
      (e) => live && setRoles((m) => new Map(m).set(i, errorMessage(e))),
    );
    return () => {
      live = false;
    };
  }, [col, i]);
  const who = person.name;
  return (
    <WhatCanDoDialog title={`What can ${who} do here?`} onClose={onClose}>
      {list.projects.length > 1 && (
        <label className="field">
          <span>Project</span>
          <select value={i} onChange={(e) => setI(Number(e.target.value))} data-testid="what-can-do-project">
            {list.projects.map((c, k) => (
              <option key={colKey(c)} value={k}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {typeof got === "string" && <p className="error-text">{got}</p>}
      {!got && <p className="muted">Loading…</p>}
      {got && typeof got !== "string" && (
        <>
          {(() => {
            const w = whatCanDo(person.access[i].role, got, person.hub, { readOnlyServer: hub.readOnly });
            return <HeldList held={w} role={w.role?.name ?? null} noAccess={w.noAccess} hides={w.role?.cannotSee ? roleCannotSee(w.role.cannotSee) : null} who={who} />;
          })()}
          {!person.hub && <p className="muted small">Hub permissions are shown to people who run the hub.</p>}
        </>
      )}
    </WhatCanDoDialog>
  );
}
