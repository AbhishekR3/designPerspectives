/**
 * The Roles tab (SEC-04, Wave 26b): one project's roles as columns and the permissions as rows, in plain-word groups.
 * Edits stay local until Save; Save first shows who gains and loses what (`diffRoles`, the same words the server writes
 * back). A roles.json that changed on disk shows the accept panel (the roles in use stay until someone accepts).
 */

import { useCallback, useEffect, useState } from "react";
import { withheld } from "../../../src/shared/permissions";
import { diffRoles, holdersIn, roleChangeText, roleIdFor } from "../../../src/shared/roleWords";
import { api, ApiError } from "../api";
import { errorMessage, notify } from "../common/notify";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { Modal } from "../panels/formParts";
import { PROJECT_PERMISSIONS, type HubInfo, type PeopleList, type ProjectPermission, type RoleDef, type RoleDiff, type RolesInfo, type RolesPending } from "../types";
import { peopleLink } from "./PeoplePage";
import { Words } from "./PeopleTab";
import { CannotSeeAbout, CannotSeeRows } from "./CannotSee";
import { DotPathsSection } from "./DotPaths";
import { OpenTypesSection } from "./OpenTypes";

const sameRoles = (a: readonly RoleDef[], b: readonly RoleDef[]) => JSON.stringify(a) === JSON.stringify(b);
const copyRole = (r: RoleDef): RoleDef => ({ ...r, permissions: [...r.permissions], cannotSee: [...r.cannotSee] });

/** The change in words as the server writes it: the roles, then the people. */
function DiffWords({ diff }: { diff: RoleDiff }) {
  const people = diff.people.map((p) => [p.gained.length ? `${p.name} gains \`${p.gained.join("`, `")}\`.` : "", p.lost.length ? `${p.name} loses \`${p.lost.join("`, `")}\`.` : ""].filter(Boolean));
  return (
    <div className="diff-words" data-testid="roles-diff">
      {diff.roles.length > 0 && (
        <>
          <h3>Roles</h3>
          <ul>
            {diff.roles.map((c) => (
              <li key={c.id}>{roleChangeText(c)}</li>
            ))}
          </ul>
        </>
      )}
      {people.length > 0 && (
        <>
          <h3>People</h3>
          <ul data-testid="roles-diff-people">
            {people.flat().map((l, i) => (
              <li key={i}>
                <Words text={l} />
              </li>
            ))}
          </ul>
        </>
      )}
      {diff.roles.length === 0 && people.length === 0 && <p className="muted">No role changes what anyone can do.</p>}
    </div>
  );
}

export function RolesTab({ hub, list, project, reloadPeople }: { hub: HubInfo; list: PeopleList; project: string | null; reloadPeople(): Promise<void> }) {
  const projects: { id: string | null; name: string }[] =
    hub.mode === "single"
      ? [{ id: null, name: hub.name }]
      : list.signIn
        ? list.projects.map((p) => ({ id: p.id, name: p.name }))
        : hub.projects.filter((p) => !p.catalog).map((p) => ({ id: p.id, name: p.name }));
  const current = projects.find((p) => p.id === project) ?? projects[0];
  // The project shown is in the address (Back and shared links keep it); put it there without a new history entry.
  const shown = current?.id ?? null;
  useEffect(() => {
    if (hub.mode === "hub" && shown && shown !== project) window.history.replaceState(window.history.state, "", peopleLink("roles", shown));
  }, [hub.mode, shown, project]);
  if (!current) return <p className="muted">There is no project whose roles you can look at.</p>;
  return (
    <div className="roles-tab" data-testid="roles-tab">
      {hub.mode === "hub" && (
        <label className="field inline-field">
          <span>Project</span>
          <select
            value={current.id ?? ""}
            onChange={(e) => {
              // The address changes, so unsaved role edits are asked about by the navigation gate.
              window.location.hash = peopleLink("roles", e.target.value);
            }}
            data-testid="roles-project"
          >
            {projects.map((p) => (
              <option key={p.id ?? ""} value={p.id ?? ""}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <RolesEditor key={current.id ?? "single"} hub={hub} list={list} projectId={current.id} projects={projects} reloadPeople={reloadPeople} />
    </div>
  );
}

function RolesEditor({
  hub,
  list,
  projectId,
  projects,
  reloadPeople,
}: {
  hub: HubInfo;
  list: PeopleList;
  projectId: string | null;
  projects: { id: string | null; name: string }[];
  reloadPeople(): Promise<void>;
}) {
  const [info, setInfo] = useState<RolesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<RoleDef[]>([]);
  const [pending, setPending] = useState<RolesPending | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const i = await api.roles(projectId);
      setInfo(i);
      setDraft(i.roles.map(copyRole));
      setError(null);
      setPending(i.pending ? await api.pendingRoles(projectId) : null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [projectId]);
  useEffect(() => void load(), [load]);

  const dirty = !!info && !sameRoles(info.roles, draft);
  // A tag typed in a "Cannot see" field is in no list until the field is left.
  const [typing, setTyping] = useState(false);
  useUnsavedGuard(dirty || typing, { scope: "page:people", message: "The role changes are not saved.", onDiscard: () => info && setDraft(info.roles.map(copyRole)) });

  if (error && !info)
    return (
      <p className="error-text" role="alert">
        Could not load the roles: {error}{" "}
        <button onClick={() => void load()} data-testid="roles-retry">
          Try again
        </button>
      </p>
    );
  if (!info) return <p className="muted">Loading…</p>;

  const editable = info.canManage && !hub.readOnly;
  const order = PROJECT_PERMISSIONS;
  const change = (id: string, f: (r: RoleDef) => RoleDef) => setDraft(draft.map((r) => (r.id === id ? f(r) : r)));
  const toggle = (id: string, perm: ProjectPermission, on: boolean) => change(id, (r) => ({ ...r, permissions: order.filter((p) => (p === perm ? on : r.permissions.includes(p))) }));
  const diff = diffRoles(info.roles, draft, holdersIn(list, projectId), projectId);
  const waiting = info.pending === true;
  const showCannotSee = editable || draft.some((r) => r.cannotSee.length > 0);
  /** The person's own role here has a list: what needs the whole project is not offered to them. */
  const inPart = info.partial === true;

  return (
    <div data-testid="roles-editor">
      {info.problem && (
        <p className="warn-note" data-testid="roles-problem">
          {info.problem}
        </p>
      )}
      {info.canManage && pending?.pending && (
        <AcceptPanel
          pending={pending}
          projectId={projectId}
          onChanged={async () => {
            await load();
            await reloadPeople();
          }}
          reload={load}
        />
      )}
      {!editable && (
        <p className="muted" data-testid="roles-readonly">
          {hub.readOnly ? "This server is read-only: the roles can be read, not changed." : "You can read these roles. Someone who manages people in this project can change them."}
        </p>
      )}
      {!draft.some((r) => r.permissions.includes("attach" as ProjectPermission)) && (
        <p className="warn-note" data-testid="roles-no-attach">
          No role here holds <code>attach</code>, so nobody can attach files. Add it to a role below.
        </p>
      )}
      {/* dp opens files on this computer for one project only, never in a hub: there it is not asked. */}
      {hub.mode === "single" && <OpenTypesSection />}
      {!inPart && <DotPathsSection project={projectId} />}
      <div className="row roles-actions">
        <span className="muted grow">
          {info.source === "presets" ? "These are the preset roles: nothing has been saved for this project yet." : "The roles this project uses."} A change takes effect on the person's next request.
        </span>
        {editable && (
          <>
            <button onClick={() => setAdding(true)} data-testid="role-new">
              New role
            </button>
            <button onClick={() => setDraft(info.presets.map(copyRole))} data-testid="roles-reset">
              Reset to presets
            </button>
            <button
              // While a change on disk waits, Accept is the step that comes first.
              className={waiting ? undefined : "primary"}
              // Not `disabled`: after a save there is nothing left to save, and the keyboard comes back here from the dialog.
              onClick={() => dirty && !waiting && setSaving(true)}
              aria-disabled={!dirty || waiting || undefined}
              title={waiting ? "A change on disk waits to be accepted first." : undefined}
              data-testid="roles-save"
            >
              Save
            </button>
          </>
        )}
      </div>
      <div className="grid-scroll" role="region" aria-label="Table of roles" tabIndex={0}>
        <table className="roles-grid" data-testid="roles-grid">
          <thead>
            <tr>
              <th scope="col">Permission</th>
              {draft.map((r) => (
                <th scope="col" key={r.id}>
                  <div className="role-head">
                    <input
                      aria-label={`Name of the role ${r.id}`}
                      value={r.name}
                      disabled={!editable}
                      onChange={(e) => change(r.id, (x) => ({ ...x, name: e.target.value }))}
                      data-testid={`role-name-${r.id}`}
                    />
                    <select
                      aria-label={`Default lens of ${r.name}`}
                      value={r.defaultLens}
                      disabled={!editable}
                      onChange={(e) => change(r.id, (x) => ({ ...x, defaultLens: e.target.value }))}
                      data-testid={`role-lens-${r.id}`}
                    >
                      {!info.lenses.some((l) => l.id === r.defaultLens) && <option value={r.defaultLens}>{`${r.defaultLens} (not a lens here: Architect is used)`}</option>}
                      {info.lenses.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                    {editable && (
                      <button className="ghost danger-text" onClick={() => setDraft(draft.filter((x) => x.id !== r.id))} data-testid={`role-delete-${r.id}`}>
                        Delete
                      </button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          {info.groups
            .filter((g) => !g.permissions.every((p) => p.group === "Hub"))
            .map((g) => (
              <tbody key={g.group}>
                <tr className="group-row">
                  <th colSpan={draft.length + 1} scope="colgroup">
                    {g.group}
                  </th>
                </tr>
                {g.permissions.map((p) => (
                  <tr key={p.name} data-testid={`perm-row-${p.name}`}>
                    <th scope="row">
                      <code>{p.name}</code>
                      <span className="muted small perm-text">
                        <Words text={p.text} />
                      </span>
                    </th>
                    {draft.map((r) => {
                      // Live: it follows the list as it is edited below.
                      const kept = withheld(r).includes(p.name as ProjectPermission);
                      return (
                        <td key={r.id} className="center">
                          <input
                            type="checkbox"
                            aria-label={`${r.name}: ${p.name}`}
                            aria-describedby={kept ? `kept-${r.id}-${p.name}` : undefined}
                            checked={r.permissions.includes(p.name as ProjectPermission)}
                            disabled={!editable}
                            onChange={(e) => toggle(r.id, p.name as ProjectPermission, e.target.checked)}
                            data-testid={`perm-${r.id}-${p.name}`}
                          />
                          {kept && (
                            <span className="kept-back" id={`kept-${r.id}-${p.name}`} data-testid={`kept-${r.id}-${p.name}`}>
                              kept back while this role has a "Cannot see" list
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          {showCannotSee && (
            <CannotSeeRows
              roles={draft}
              tags={info.tags}
              editable={editable}
              tellWho={list.signIn && !inPart}
              onTyping={setTyping}
              onChange={(id, cannotSee) => change(id, (r) => ({ ...r, cannotSee }))}
            />
          )}
        </table>
      </div>
      {showCannotSee && <CannotSeeAbout />}
      <p className="muted small" data-testid="roles-comments-note">
        Comments are visible to everyone who can open the project; no role hides them. One about something a role cannot see says so without naming it.
      </p>
      <p className="muted small">Every project keeps at least one person who can manage it, so a save that would leave nobody who can is refused.</p>
      {adding && (
        <NewRoleDialog
          info={info}
          draft={draft}
          projectId={projectId}
          projects={projects}
          onClose={() => setAdding(false)}
          onAdd={(r) => {
            setDraft([...draft, r]);
            setAdding(false);
          }}
        />
      )}
      {saving && (
        <SaveDialog
          diff={diff}
          onCancel={() => setSaving(false)}
          onSave={async () => {
            try {
              await api.saveRoles(projectId, draft);
            } catch (e) {
              // A change waits on disk: the accept panel comes first.
              if (e instanceof ApiError && e.status === 409) {
                setSaving(false);
                notify.error(e.message);
                await load();
                return;
              }
              throw e;
            }
            setSaving(false);
            notify.success("The roles were saved.");
            await load();
            await reloadPeople();
          }}
        />
      )}
    </div>
  );
}

function SaveDialog({ diff, onCancel, onSave }: { diff: RoleDiff; onCancel(): void; onSave(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Save the roles?" onClose={onCancel} testId="roles-save-dialog">
      <DiffWords diff={diff} />
      <p className="muted small">The change takes effect on each person's next request.</p>
      {err && (
        <div className="dialog-error" role="alert" data-testid="roles-save-error">
          {err}
        </div>
      )}
      <div className="modal-actions">
        <button onClick={onCancel} data-testid="roles-save-cancel">
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy}
          data-autofocus
          onClick={() => {
            setBusy(true);
            setErr(null);
            onSave().catch((e) => {
              setErr(errorMessage(e));
              notify.error(errorMessage(e));
              setBusy(false);
            });
          }}
          data-testid="roles-save-confirm"
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function AcceptPanel({ pending, projectId, onChanged, reload }: { pending: RolesPending; projectId: string | null; onChanged(): Promise<void>; reload(): Promise<void> }) {
  const p = pending.pending!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const accept = async () => {
    if (!p.hash) return;
    setBusy(true);
    setErr(null);
    try {
      await api.acceptRoles(projectId, p.hash);
      notify.success("The role definitions were accepted.");
      await onChanged();
    } catch (e) {
      setErr(errorMessage(e));
      notify.error(errorMessage(e));
      // It changed again since it was shown: look at the new one.
      if (e instanceof ApiError && e.status === 409) await reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="warn-note accept-panel" data-testid="roles-pending">
      <h3>The role definitions changed on disk: review and accept</h3>
      <p className="muted small">Until they are accepted, designPerspectives keeps using the roles it accepted before. A pull or a hand edit cannot grant rights by itself.</p>
      {p.problem ? (
        <p className="error-text" data-testid="roles-pending-problem">
          {p.problem}
        </p>
      ) : (
        p.diff && <DiffWords diff={p.diff} />
      )}
      {err && (
        <p className="error-text" role="alert">
          {err}
        </p>
      )}
      {!p.problem && p.hash && (
        <button className="primary" onClick={() => void accept()} disabled={busy} data-testid="roles-accept">
          Accept
        </button>
      )}
    </section>
  );
}

function NewRoleDialog({
  info,
  draft,
  projectId,
  projects,
  onClose,
  onAdd,
}: {
  info: RolesInfo;
  draft: RoleDef[];
  projectId: string | null;
  projects: { id: string | null; name: string }[];
  onClose(): void;
  onAdd(r: RoleDef): void;
}) {
  const others = projects.filter((p) => p.id !== projectId);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"empty" | "preset" | "copy">("empty");
  const [preset, setPreset] = useState(info.presets[0]?.id ?? "");
  const [from, setFrom] = useState(others[0]?.id ?? "");
  const [theirs, setTheirs] = useState<RolesInfo | null>(null);
  const [which, setWhich] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== "copy" || !from) return;
    let live = true;
    setTheirs(null);
    api.roles(from).then(
      (r) => {
        if (!live) return;
        setTheirs(r);
        setWhich(r.roles[0]?.id ?? "");
        setErr(null);
      },
      (e) => live && setErr(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [kind, from]);
  const source: RoleDef | undefined = kind === "preset" ? info.presets.find((r) => r.id === preset) : kind === "copy" ? theirs?.roles.find((r) => r.id === which) : undefined;
  const ready = !!name.trim() && (kind === "empty" || !!source);
  const add = () => {
    const id = roleIdFor(
      name.trim(),
      draft.map((r) => r.id),
    );
    if (!id) {
      setErr("No role id is free for this name: give the role another name.");
      return;
    }
    onAdd(source ? { ...copyRole(source), id, name: name.trim() } : { id, name: name.trim(), permissions: [], defaultLens: "architect", cannotSee: [] });
  };
  return (
    <Modal title="New role" onClose={onClose} testId="role-new-dialog">
      <form
        className="dec-new"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) add();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input data-autofocus value={name} onChange={(e) => setName(e.target.value)} data-testid="role-new-name" />
        </label>
        <div className="field">
          <span>Start from</span>
          <label className="check">
            <input type="radio" name="role-kind" checked={kind === "empty"} onChange={() => setKind("empty")} data-testid="role-new-empty" /> An empty role (no permissions)
          </label>
          <label className="check">
            <input type="radio" name="role-kind" checked={kind === "preset"} onChange={() => setKind("preset")} data-testid="role-new-preset" /> A preset
          </label>
          {kind === "preset" && (
            <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Preset" data-testid="role-new-preset-pick">
              {info.presets.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {others.length > 0 && (
            <label className="check">
              <input type="radio" name="role-kind" checked={kind === "copy"} onChange={() => setKind("copy")} data-testid="role-new-copy" /> A copy of a role in another project
            </label>
          )}
          {kind === "copy" && (
            <>
              <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Project to copy from" data-testid="role-new-copy-project">
                {others.map((p) => (
                  <option key={p.id ?? ""} value={p.id ?? ""}>
                    {p.name}
                  </option>
                ))}
              </select>
              {theirs && (
                <select value={which} onChange={(e) => setWhich(e.target.value)} aria-label="Role to copy" data-testid="role-new-copy-role">
                  {theirs.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
              {theirs?.partial && source && !source.cannotSee.length && (
                <p className="warn-note" role="status" data-testid="role-new-copy-partial">
                  Your role in that project does not show you everything, so dP cannot say whether this role has a "Cannot see" list there, and copies none. Look at the list of the new role before you
                  save.
                </p>
              )}
            </>
          )}
        </div>
        {err && (
          <div className="dialog-error" role="alert">
            {err}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!ready} data-testid="role-new-add">
            Add role
          </button>
        </div>
      </form>
    </Modal>
  );
}
