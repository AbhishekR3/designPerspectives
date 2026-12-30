import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { useEffect, useId, useRef, useState } from "react";
import { useCodeOff } from "../common/codeOff";
import { api } from "../api";
import { Modal, useBusy } from "./formParts";
import { confirmDialog, promptDialog } from "../common/dialogs";
import { errorMessage, run } from "../common/notify";
import { useLocalFiles } from "../common/LocalFiles";
import { extOf, neverReason, SOURCE_TEXT } from "../../../src/shared/openLists";

/** Browse the code folder and pick a file or folder. `filesOnly`: a folder can only be opened. */
export function CodePicker({ onPick, onClose, filesOnly = false, accept }: { onPick(path: string): void; onClose(): void; filesOnly?: boolean; accept?(file: string): boolean }) {
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<{ name: string; path: string; type: "dir" | "file" }[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .codeTree(path)
      .then((r) => {
        setEntries(r.entries);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [path]);
  // The button that opened a folder is not in the next list: the focus goes to the first one there.
  const list = useRef<HTMLUListElement>(null);
  const walked = useRef(false);
  const walk = (to: string) => {
    walked.current = true;
    setPath(to);
  };
  useEffect(() => {
    if (walked.current) list.current?.querySelector("button")?.focus();
  }, [entries]);
  const up = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const listed = entries.filter((e) => e.type === "dir" || !accept || accept(e.name));
  return (
    <Modal title={filesOnly ? "Choose a file of this code" : "Choose code"} onClose={onClose}>
      <div className="muted small">Folder: /{path}</div>
      {error && <div className="error">{error}</div>}
      <ul className="picker" data-testid="code-picker" ref={list}>
        {path && (
          <li>
            <button className="link" onClick={() => walk(up)}>
              ↑ ..
            </button>
          </li>
        )}
        {listed.map((e) => (
          <li key={e.path} className="row between">
            <button className="link" onClick={() => (e.type === "dir" ? walk(e.path) : onPick(e.path))} data-testid={`pick-${e.path}`}>
              {e.type === "dir" ? "📁" : "📄"} {e.name}
            </button>
            {(e.type === "file" || !filesOnly) && (
              <button onClick={() => onPick(e.path)} aria-label={`Select ${e.name}`} title={`Select ${e.name}`}>
                Select
              </button>
            )}
          </li>
        ))}
        {listed.length === 0 && !error && <li className="muted">{entries.length ? "No file of this kind here." : "This folder is empty."}</li>}
      </ul>
    </Modal>
  );
}

/**
 * "+ New planned file" (drafts only): ask for a path, plan the file in the draft and map the path to
 * `ownerId` (an element or a relationship), as one request: both happen or neither. Then open it.
 */
export function NewPlannedFile({ ownerId, paths, mutate, onOpenFile }: { ownerId: string; paths: string[]; mutate(fn: () => Promise<unknown>): Promise<boolean>; onOpenFile(path: string): void }) {
  const create = async () => {
    const folder = paths.find((x) => !/\.[A-Za-z0-9]+$/.test(x)) ?? paths[0]?.replace(/[^/]*$/, "") ?? "";
    const path = await promptDialog({ title: "Path of the new file", label: "Relative to the code folder", initial: folder ? `${folder.replace(/\/$/, "")}/` : "", confirmLabel: "Create" });
    if (!path) return;
    const done = await mutate(() => api.newCodeFile(path, "", ownerId));
    if (done) onOpenFile(path);
  };
  return (
    <button onClick={() => void create()} data-testid="new-planned-file">
      + New planned file
    </button>
  );
}

/** "Open code diagram": a Section footer, so it also works while the panel is read-only. */
export function OpenCodeDiagram({ onOpen }: { onOpen(): void }) {
  return (
    <button onClick={onOpen} data-testid="open-code-diagram">
      Open code diagram
    </button>
  );
}

/** The code paths of an element or connector, with a picker. */
export function CodePaths({ paths, onSave }: { paths: string[]; onSave(paths: string[]): void }) {
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState("");
  const codeOff = useCodeOff();
  const why = useId();
  const add = (p: string) => {
    const v = p.trim();
    if (v && !paths.includes(v)) onSave([...paths, v]);
    setText("");
  };
  return (
    <div data-testid="code-paths">
      <ul className="links">
        {paths.map((p, i) => (
          <li key={p} data-part={i}>
            <code>{p}</code>
            <button className="icon edit-only" aria-label={`Remove ${p}`} title={`Remove ${p}`} onClick={() => onSave(paths.filter((x) => x !== p))}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="row edit-only">
        <input placeholder="path/to/file or folder" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add(text)} data-testid="code-path-input" />
        <button onClick={() => add(text)} disabled={!text.trim()}>
          Add
        </button>
        <button onClick={() => !codeOff && setPicking(true)} aria-disabled={codeOff ? true : undefined} aria-describedby={codeOff ? why : undefined} data-testid="code-browse">
          Browse…
        </button>
      </div>
      {codeOff && (
        <p className="muted small edit-only" id={why} data-testid="code-browse-off">
          {codeOff}
        </p>
      )}
      {picking && (
        <CodePicker
          onClose={() => setPicking(false)}
          onPick={(p) => {
            add(p);
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Choose the file of one end of a relationship: where a call leaves its source ("Leaves from file") or arrives at
 * its destination ("Arrives at file"). The choices are the files behind that element's code paths. The code
 * diagram draws the line to this file; "not set" lets the diagram guess it from imports.
 */
export function CodeEndPicker({
  label,
  ownerId,
  paths,
  value,
  readOnly,
  onChange,
  testId,
  part,
}: {
  label: string;
  /** As in `TextField`. */
  part?: string;
  ownerId: string;
  /** The owner's code paths: the list of files is loaded again when they change. */
  paths: string[];
  value: string;
  readOnly: boolean;
  onChange(file: string): void;
  testId: string;
}) {
  const [files, setFiles] = useState<string[] | null>(null);
  const key = paths.join("\n");
  useEffect(() => {
    let live = true;
    api
      .codeFiles(ownerId)
      .then((r) => live && setFiles(r.files))
      .catch(() => live && setFiles([]));
    return () => {
      live = false;
    };
  }, [ownerId, key]);
  const codeOff = useCodeOff();
  const why = useId();
  const choices = files ?? [];
  // With no code to read, nothing says whether a file is there.
  const listed = !value || choices.includes(value);
  if (readOnly) {
    return (
      <p className="small" data-part={part}>
        {label}: {value ? <code>{value}</code> : <span className="muted">not set</span>}
      </p>
    );
  }
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={codeOff ? why : undefined} data-part={part} data-testid={testId}>
        <option value="">— not set (guess from imports) —</option>
        {!listed && <option value={value}>{codeOff ? value : `${value} (not found in the code)`}</option>}
        {choices.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </select>
      {codeOff && (
        <span className="muted small" id={why}>
          {codeOff}
        </span>
      )}
    </label>
  );
}

const PLANNED_TEXT: Record<string, string> = {
  added: "New file planned in this draft.",
  changed: "This draft plans a change to this file.",
  deleted: "This draft plans to delete this file (the current version is shown).",
};

const NOT_IN_FOLDER = "Not in the code folder: a new file planned in this draft.";

/**
 * Show one source file. On main and at a git ref it is read-only (code is not changed on main: a change is planned in a
 * draft and written when the draft is applied). In a draft, saving plans the change; a file with a planned change also has
 * a Compare view with the code folder's file.
 */
export function FileEditor({
  path,
  lines,
  onClose,
  inDraft = false,
  onChanged,
  readOnlyNote = "Read-only.",
  forceReadOnly = false,
  atRef = false,
  draftTitle = "",
}: {
  path: string;
  /** Lines to scroll to and select when the file opens (a cited range). */
  lines?: { from: number; to: number };
  onClose(): void;
  inDraft?: boolean;
  onChanged?(): void;
  /** Why the server says the file cannot be saved here (a git version, or the person's role). */ readOnlyNote?: string;
  /** Open it for reading only, whatever the person's role allows (a file a decision links to). */
  forceReadOnly?: boolean;
  /** The file is shown at an earlier version from git. */
  atRef?: boolean;
  /** The title of the draft shown (when `inDraft`). */
  draftTitle?: string;
}) {
  const { canOpen } = useLocalFiles();
  const [originalFile, setOriginalFile] = useState<{ content: string; mtime: number } | null | undefined>(undefined);
  const [tab, setTab] = useState<"planned" | "original" | "compare">("planned");
  const [content, setContent] = useState<string | null>(null);
  const [orig, setOrig] = useState("");
  const [mtime, setMtime] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [planned, setPlanned] = useState<string | null>(null);
  const [serverReadOnly, setReadOnly] = useState(false);
  // The name of the file, or of a folder it is in, starts with a dot: dp shows it masked and never writes, plans or opens it.
  const [masked, setMasked] = useState(false);
  const readOnly = forceReadOnly || serverReadOnly || masked;
  const load = () =>
    api
      .codeFile(path)
      .then((f) => {
        setContent(f.content);
        setOrig(f.content);
        setMtime(f.mtime);
        setPlanned(f.planned);
        setReadOnly(f.readOnly);
        setMasked(!!f.masked);
        setOriginalFile(f.original);
      })
      .catch((e) => setError(errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const act = async (fn: () => Promise<unknown>, close = false) => {
    try {
      await fn();
      setError(null);
      onChanged?.();
      if (close) onClose();
      else await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const editor = useRef<HTMLTextAreaElement>(null);
  const shownLines = useRef<string | null>(null);
  useEffect(() => {
    // Once per file and range: scroll to the cited lines and select them.
    const el = editor.current;
    if (!lines || content === null || !el || shownLines.current === `${path}:${lines.from}-${lines.to}`) return;
    shownLines.current = `${path}:${lines.from}-${lines.to}`;
    const rows = content.split("\n");
    const from = Math.max(1, Math.min(lines.from, rows.length));
    const to = Math.max(from, Math.min(lines.to, rows.length));
    const start = rows.slice(0, from - 1).reduce((n, r) => n + r.length + 1, 0);
    const end = rows.slice(0, to).reduce((n, r) => n + r.length + 1, 0) - 1;
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, Math.max(start, end));
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
    el.scrollTop = Math.max(0, (from - 3) * lh);
  }, [content, lines, path]);
  const dirty = content !== null && content !== orig;
  const frozen = readOnly || planned === "deleted";
  const canSave = dirty && !readOnly && planned !== "deleted";
  const [saving, guard] = useBusy();
  const save = () =>
    guard(async () => {
      if (content === null || !canSave) return;
      try {
        const r = await api.saveCodeFile(path, content, mtime);
        setMtime(r.mtime);
        setOrig(content);
        setSaved(true);
        setError(null);
        if (inDraft) {
          onChanged?.();
          await load();
        }
      } catch (e) {
        setError(errorMessage(e));
      }
    });
  // With no code folder there is only what the draft holds, and the reason in place of the file.
  const codeOff = useCodeOff();
  const noOriginal = codeOff ?? NOT_IN_FOLDER;
  const plannedEdit = inDraft && (planned === "changed" || planned === "added") && originalFile !== undefined;
  const versionLabel = atRef
    ? "Earlier version from git, read-only"
    : !inDraft
      ? "Original (code folder), read-only"
      : planned === "deleted"
        ? `Planned deletion in draft ${draftTitle}`
        : planned
          ? `Planned change in draft ${draftTitle}`
          : "Original (code folder)";
  // The code folder holds this file (so "Open in your editor" has something to open).
  const inFolder = !atRef && (!inDraft || planned === null || planned === "deleted" || (planned === "changed" && originalFile !== null));
  const ext = extOf(path);
  const canEditor = content !== null && codeOff === null && !masked && canOpen && inFolder && SOURCE_TEXT.includes(ext) && neverReason(ext) === null;
  const showTab = plannedEdit ? tab : "planned";
  const confirmLeave = useUnsavedGuard(dirty, { scope: "dialog", message: "This file has changes that are not saved.", onDiscard: onClose });
  return (
    <Modal title={path} onClose={onClose} guard={confirmLeave} wide>
      <div className="muted small" data-testid="code-version-label">
        {versionLabel}
      </div>
      {plannedEdit && (
        <div className="tabs small" role="tablist" aria-label="Version shown">
          {(
            [
              ["planned", "Planned change"],
              ["original", "Original"],
              ["compare", "Compare"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={showTab === k} className={showTab === k ? "on" : ""} onClick={() => setTab(k)} data-testid={`code-tab-${k}`}>
              {label}
            </button>
          ))}
        </div>
      )}
      {masked && (
        <div className="note small" data-testid="code-masked-note">
          Read-only: the name of this file, or of a folder it is in, starts with a dot. Secret values are masked.
        </div>
      )}
      {readOnly && !masked && (
        <div className="note small" data-testid="code-readonly-note">
          {readOnlyNote}
        </div>
      )}
      {!readOnly && planned === "deleted" && (
        <div className="note small" data-testid="code-readonly-note">
          Read-only: this file is planned for deletion in this draft.
        </div>
      )}
      {inDraft && readOnly && planned && (
        <div className="draft-note small" data-testid="code-draft-note">
          {PLANNED_TEXT[planned]}
        </div>
      )}
      {inDraft && !readOnly && content !== null && (
        <div className="draft-note small" data-testid="code-draft-note">
          {planned ? PLANNED_TEXT[planned] : "Saving here plans the change in the draft."} The code folder is only written when the draft is applied.
          <span className="spacer" />
          {planned && (
            <button className="small" onClick={() => act(() => api.revertCodeFile(path), planned === "added" || codeOff !== null)} data-testid="code-revert">
              {planned === "added" ? "Drop the new file" : codeOff !== null ? "Drop the planned edit" : "Revert to the code folder's version"}
            </button>
          )}
          {planned !== "deleted" && planned !== "added" && (
            <button
              className="small"
              onClick={async () => (await confirmDialog({ title: `Plan to delete ${path}?`, confirmLabel: "Plan deletion", danger: true })) && act(() => api.deleteCodeFile(path))}
              data-testid="code-plan-delete"
            >
              Plan deletion
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {content === null && !error && (
        <p className="muted" data-testid="code-loading">
          Loading…
        </p>
      )}
      {content !== null && showTab === "original" && (
        <textarea
          className="code-editor"
          readOnly
          value={originalFile ? originalFile.content : noOriginal}
          spellCheck={false}
          aria-label="Original (code folder), read-only"
          data-testid="code-original"
        />
      )}
      {content !== null && showTab === "compare" && (
        <div className="code-compare" data-testid="code-compare">
          <div className="code-compare-pane">
            <div className="muted small">Original (code folder), read-only</div>
            <textarea
              className="code-editor"
              readOnly
              value={originalFile ? originalFile.content : noOriginal}
              spellCheck={false}
              aria-label="Original (code folder), read-only"
              data-testid="code-compare-original"
            />
          </div>
          <div className="code-compare-pane">
            <div className="muted small">Planned change in draft {draftTitle}</div>
            <textarea className="code-editor" readOnly value={content} spellCheck={false} aria-label={`Planned change in draft ${draftTitle}, read-only`} data-testid="code-compare-planned" />
          </div>
        </div>
      )}
      {content !== null && showTab === "planned" && (
        <textarea
          ref={editor}
          className="code-editor"
          value={planned === "deleted" && codeOff !== null ? codeOff : content}
          readOnly={frozen}
          spellCheck={false}
          // Ctrl/Cmd+S saves to the draft here; the shortcut of every page (common/saveShortcut.ts) leaves this element alone.
          data-own-save="true"
          onChange={(e) => {
            setContent(e.target.value);
            setSaved(false);
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              if (canSave) void save();
            }
            if (e.key === "Tab" && !frozen) {
              e.preventDefault();
              const t = e.currentTarget;
              const { selectionStart: a, selectionEnd: b } = t;
              setContent(content.slice(0, a) + "    " + content.slice(b));
              requestAnimationFrame(() => (t.selectionStart = t.selectionEnd = a + 4));
            }
          }}
          data-testid="code-editor"
        />
      )}
      <div className="modal-actions">
        <span className="muted small">{saved ? "Saved to the draft." : dirty ? "Unsaved changes" : readOnly || content === null ? "" : "Ctrl/Cmd+S saves to the draft"}</span>
        {canEditor && (
          <>
            <button type="button" className="small" onClick={() => void run(() => api.openCodeLocal(path))} data-testid="code-open-editor">
              Open in your editor
            </button>
            <span className="muted small">Opens the code folder's file in this computer's text editor. Changes made there are not part of any draft.</span>
          </>
        )}
        <span className="spacer" />
        <button onClick={async () => (await confirmLeave()) && onClose()}>Close</button>
        {!readOnly && content !== null && (
          <button className="primary" onClick={() => void save()} disabled={!canSave} aria-busy={saving} data-testid="code-save">
            Save
          </button>
        )}
      </div>
    </Modal>
  );
}
