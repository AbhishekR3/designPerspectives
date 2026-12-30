/**
 * A new project in the hub (HUB-01): a name, an ID and "How do you want to start?". The words and the rules are in
 * startChoice.ts. A start from existing code goes on in the guided import, "By hand, with LLM help" opens with the BMO chat.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { routeChosen } from "../common/bmoConnect";
import { ConnectLlm } from "../common/ConnectLlm";
import { confirmDialog } from "../common/dialogs";
import { errorMessage } from "../common/notify";
import { plural } from "../common/plural";
import { projectLink } from "../hooks/useNavigation";
import { Modal } from "../panels/formParts";
import {
  CODE_FOLDER_LABEL,
  createProject,
  FOLDER_HINT,
  FOLDER_LABEL,
  codeFolderHint,
  foldersFor,
  isAboutCodeFolder,
  folderText,
  idOf,
  llmState,
  llmText,
  missingText,
  moreFoldersText,
  nameOf,
  newProjectBody,
  noFoldersText,
  OWN_HISTORY_DEMO,
  OWN_HISTORY_HINT,
  OWN_HISTORY_LABEL,
  ownHistoryBlocked,
  pickedFolder,
  startChoice,
  startChoices,
  startPage,
  startWith,
  type FolderKind,
  type HubFolder,
  type StartForm,
  type StartId,
} from "../startChoice";
import type { BmoStatus, HubFoldersAnswer, HubInfo, NewProjectAnswer } from "../types";
import { peopleLink } from "./PeoplePage";

/** The hub's folders, and the repository the hub is in: read when the dialog opens, and again on "Look again". */
function useHubFolders() {
  const [list, setList] = useState<HubFoldersAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);
  const seq = useRef(0); // only the latest answer counts
  const look = useCallback(() => {
    const n = ++seq.current;
    asked.current = true;
    setBusy(true);
    setError(null);
    api
      .hubFolders()
      .then(
        (a) => n === seq.current && setList(a),
        (e) => n === seq.current && setError(errorMessage(e)),
      )
      .finally(() => n === seq.current && setBusy(false));
  }, []);
  useEffect(() => {
    if (!asked.current) look();
  }, [look]);
  return { list, error, busy, look };
}

interface Props {
  hub: HubInfo;
  /** The hub's BMO status, or null while it is not known. */
  bmo: BmoStatus | null;
  onClose(): void;
  /** Made: `to` is the address to go to. */
  onCreated(to: string): void;
  onFailed(): void;
  /** A way to an LLM was chosen, or put off, on this machine. */
  onConnect(): void;
}

export function NewProjectDialog({ hub, bmo, onClose, onCreated, onFailed, onConnect }: Props) {
  const uid = useId();
  // A project whose model cannot be loaded cannot be copied (the server refuses it).
  const copyable = hub.projects.filter((p) => !p.catalog && !p.error);
  const [start, setStart] = useState<StartId>("empty");
  // Null until the person types: then the name and the ID follow the folder that is picked, and the ID the name.
  const [name, setName] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [from, setFrom] = useState(copyable[0]?.id ?? "");
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // a second press before the next render sends nothing
  const [err, setErr] = useState<string | null>(null);
  const [own, setOwn] = useState(false);
  const [codeRoot, setCodeRoot] = useState("");
  // "Only people I add" (SEC-05): with sign-in on, everyone else gets no access in the new project.
  const [only, setOnly] = useState(false);
  const [made, setMade] = useState<NewProjectAnswer | null>(null);
  /** How often Create was pressed with something missing: what is missing is said each time. */
  const [refused, setRefused] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const radios = useRef(new Map<StartId, HTMLInputElement>());

  const choice = startChoice(start);
  const kind = choice.folder ?? null;
  const folders = useHubFolders();
  const offered = kind ? foldersFor(kind, folders.list) : [];
  const picked = kind ? pickedFolder(offered, pick) : null;
  const blocked = ownHistoryBlocked({ start, name, id, folder: picked }, folders.list);
  const form: StartForm = { start, name, id, folder: picked, from, onlyPeopleIAdd: only, ownHistory: own && !blocked, codeRoot };
  const close = () => {
    if (!running.current) onClose();
  };
  const missing = missingText(form);
  const codeRefused = !!err && isAboutCodeFolder(err, codeRoot);
  const llm = choice.without ? llmState(bmo, !!bmo && routeChosen(bmo)) : null;
  const llmNote = llmText(llm);

  const open = (project: string) => {
    startWith(project, start);
    onCreated(projectLink(project, { page: startPage(start) ?? undefined }));
  };
  /** Pick a choice from outside its radio button: the focus goes to it, since what was pressed is gone after this. */
  const goTo = (to: StartId) => {
    radios.current.get(to)?.focus();
    setStart(to);
  };

  if (made?.onlyPeopleIAdd) {
    const o = made.onlyPeopleIAdd;
    return (
      <Modal title="Project created" onClose={() => open(made.id)} testId="project-new-done">
        <p data-testid="project-new-access">
          Only you ({o.roleName}). Everyone else: no access. Give people access in{" "}
          <a
            href={peopleLink("people")}
            onClick={(e) => {
              e.preventDefault();
              onCreated(peopleLink("people"));
            }}
          >
            People and permissions
          </a>
          .
        </p>
        {o.noAccess.length > 0 && <p className="muted small">No access: {o.noAccess.join(", ")}.</p>}
        <div className="modal-actions">
          <button className="primary" data-autofocus onClick={() => open(made.id)} data-testid="project-new-open">
            Open the project
          </button>
        </div>
      </Modal>
    );
  }

  const create = () => {
    if (running.current) return;
    if (missing) return setRefused((n) => n + 1);
    setRefused(0);
    running.current = true;
    setBusy(true);
    setErr(null);
    createProject(start, newProjectBody(form), api.addProject, confirmDialog)
      .then((a) => (a.onlyPeopleIAdd ? setMade(a) : open(a.id)))
      .catch((x) => {
        setErr(errorMessage(x));
        // The request may have worked on the server all the same (a lost answer): show what is there now.
        onFailed();
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  };

  return (
    <>
      <Modal title="New project" onClose={close} testId="project-new-dialog" wide>
        <form
          className="dec-new start-form"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <div className="start-names">
            <label className="field">
              <span>Name</span>
              <input
                data-autofocus
                value={nameOf(form)}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Cards"
                data-typed={nameOf(form).trim() ? "true" : undefined}
                data-testid="project-new-name"
              />
            </label>
            <label className="field">
              <span>{kind ? "ID" : "Folder and ID"}</span>
              <input value={idOf(form)} onChange={(e) => setId(e.target.value)} data-testid="project-new-id" />
            </label>
          </div>
          <div className="field">
            <span id={`${uid}-how`}>How do you want to start?</span>
            <div className="dec-kinds" role="radiogroup" aria-labelledby={`${uid}-how`}>
              {startChoices(copyable.length > 0).map((c) => (
                <label key={c.id} className={`dec-kind${start === c.id ? " on" : ""}`}>
                  <input
                    type="radio"
                    name="tpl"
                    ref={(el) => {
                      if (el) radios.current.set(c.id, el);
                      else radios.current.delete(c.id);
                    }}
                    checked={start === c.id}
                    onChange={() => setStart(c.id)}
                    aria-labelledby={`${uid}-${c.id}`}
                    aria-describedby={`${uid}-${c.id}-hint`}
                    data-testid={`project-new-${c.id}`}
                  />
                  <span id={`${uid}-${c.id}`}>
                    <strong>{c.label}</strong> {c.recommended && <span className="pill-badge">recommended</span>}
                  </span>
                  <span className="muted small" id={`${uid}-${c.id}-hint`}>
                    {c.hint}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {kind && <FolderPick kind={kind} folders={offered} picked={form.folder} hub={folders} onPick={setPick} />}
          {start === "copy" && (
            <label className="field">
              <span>Project to copy</span>
              <select value={from} onChange={(e) => setFrom(e.target.value)} data-testid="project-new-copy-from">
                {copyable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name || p.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {/* Always there, so that a screen reader says what a choice needs when it is picked. */}
          <div role="status" className="start-status" data-testid="project-new-llm">
            {llmNote && <p className="small">{llmNote}</p>}
          </div>
          {llmNote && choice.without && (
            <div className="row wrap">
              {llm === "none" && (
                <button type="button" onClick={() => setConnecting(true)} data-testid="project-new-connect">
                  Connect
                </button>
              )}
              <button type="button" onClick={() => goTo(choice.without!.start)} data-testid="project-new-without">
                {choice.without.label}
              </button>
            </div>
          )}

          <label className="field">
            <span>{CODE_FOLDER_LABEL}</span>
            <input
              value={codeRoot}
              onChange={(e) => {
                setCodeRoot(e.target.value);
                if (codeRefused) setErr(null);
              }}
              aria-label={CODE_FOLDER_LABEL}
              aria-invalid={codeRefused || undefined}
              aria-describedby={`${codeRefused ? `${uid}-error ` : ""}${uid}-code-hint`}
              spellCheck={false}
              data-testid="project-new-code-folder"
            />
            <span id={`${uid}-code-hint`}>{codeFolderHint(false)}</span>
          </label>

          {start === "demo" ? (
            <p className="muted small" data-testid="project-new-history-demo">
              {OWN_HISTORY_DEMO}
            </p>
          ) : (
            <div className="start-history">
              {/* Never `disabled`: it stays in reach of the keyboard, and its reason is read with it. */}
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.ownHistory}
                  aria-disabled={blocked ? true : undefined}
                  onChange={(e) => !blocked && setOwn(e.target.checked)}
                  aria-describedby={`${uid}-own-hint${blocked ? ` ${uid}-own-why` : ""}`}
                  data-testid="project-new-history"
                />{" "}
                {OWN_HISTORY_LABEL}
              </label>
              <p className="muted small" id={`${uid}-own-hint`}>
                {OWN_HISTORY_HINT}
              </p>
              {blocked && (
                <p className="small" id={`${uid}-own-why`} data-testid="project-new-history-why">
                  {blocked}
                </p>
              )}
            </div>
          )}

          {hub.loginRequired && (
            <label className="check" title="Everyone else gets no access in the new project; you can give people access afterwards.">
              <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} data-testid="project-new-only" /> Only people I add
            </label>
          )}
          {err && (
            <p className="error-text" role="alert" id={`${uid}-error`} data-testid="project-new-error">
              {err}
            </p>
          )}
          <div className="modal-actions">
            {missing && (
              <span className="muted small start-missing" id={`${uid}-missing`} data-testid="project-new-missing">
                {missing}
              </span>
            )}
            <button type="button" className="ghost" onClick={close} aria-disabled={busy || undefined}>
              Cancel
            </button>
            {/* What is missing stands beside the button already: this says it aloud. */}
            {missing && refused > 0 && (
              <span role="alert" className="sr-only" key={refused} data-testid="project-new-refused">
                {missing}
              </span>
            )}
            {/* Never `disabled`: it keeps the focus while it works, and with something missing a press says what. */}
            <button
              type="submit"
              className="primary"
              aria-disabled={busy || missing !== null || undefined}
              aria-busy={busy || undefined}
              aria-describedby={missing ? `${uid}-missing` : undefined}
              data-testid="project-new-create"
            >
              Create
            </button>
          </div>
        </form>
      </Modal>
      {connecting && bmo && (
        <Modal title="Connect an LLM" onClose={() => setConnecting(false)} testId="project-new-connect-dialog">
          <ConnectLlm
            status={bmo}
            onHandoff={() => {
              // An LLM is reachable now, so the Connect button that opened this is gone.
              goTo(start);
              setConnecting(false);
              onConnect();
            }}
            onNotNow={() => {
              setConnecting(false);
              onConnect();
            }}
          />
        </Modal>
      )}
    </>
  );
}

/** The folder a project is made from: one of those the server lists. The list can be read again after something was put there. */
export function FolderPick({
  kind,
  folders,
  picked,
  hub,
  onPick,
}: {
  kind: FolderKind;
  folders: readonly HubFolder[];
  picked: HubFolder | null;
  hub: { list: HubFoldersAnswer | null; error: string | null; busy: boolean; look(): void };
  onPick(path: string): void;
}) {
  const uid = useId();
  const { list, error, busy, look } = hub;
  const status = busy ? "Looking for folders…" : !list ? null : folders.length === 0 ? noFoldersText(kind, list.dir) : `${plural(folders.length, "folder")} found.`;
  const more = list && moreFoldersText(list);
  return (
    <div className="start-folder" data-testid="project-new-folders">
      {folders.length > 0 && (
        <label className="field">
          <span>{FOLDER_LABEL[kind]}</span>
          <select value={picked?.path ?? ""} onChange={(e) => onPick(e.target.value)} aria-describedby={`${uid}-hint`} data-testid="project-new-folder">
            {!picked && <option value="">Choose a folder…</option>}
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {folderText(kind, f)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="row wrap">
        <span role="status" className="small start-status" data-testid="project-new-folder-status">
          {status}
        </span>
        <button type="button" onClick={() => !busy && look()} aria-disabled={busy || undefined} data-testid="project-new-look">
          Look again
        </button>
      </div>
      {error && (
        <p className="error-text" role="alert">
          The folders could not be read: {error}
        </p>
      )}
      {more && <p className="muted small">{more}</p>}
      <p className="muted small" id={`${uid}-hint`}>
        {FOLDER_HINT[kind]}
      </p>
    </div>
  );
}
