/**
 * Attachments (Wave 16a): the strip of files attached to a thing, the attach button, opening a file, pasting an image,
 * and the project's file usage. Files live in the project's own store and are shown from blob URLs
 * (`attachmentBlobs.ts`); a local file reference (Wave 16b) is shown as text with a Copy path button.
 *
 * The UI refuses nothing about a file itself: the server decides (type, size, count) and its sentence is shown.
 * A static export holds the files only when it was written with them. A file it holds is shown and opens as in the app,
 * except that a PDF is a download (a tab of a blob would inherit the page's policy). A file it does not hold is shown as
 * its name, "Not in this snapshot", and nothing is read for it. `fileHere` says which of the two a file is.
 */

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type ReactNode } from "react";
import { api } from "../api";
import { inSnapshot, isExport } from "../exportMode";
import { Modal, Section, useReadOnly } from "../panels/formParts";
import {
  ATTACHMENT_TYPE_INFO,
  ATTACHMENT_PROJECT_MAX_BYTES,
  type AttachmentChange,
  type AttachmentRef,
  type AttachmentType,
  type AttachmentUsage,
  type LocalAttachment,
  type StoredAttachment,
} from "../types";
import { attachmentTypeOfMime, savedAttachmentName } from "../../../src/shared/attachmentNames";
import { acquireAttachment, holdForTab } from "./attachmentBlobs";
import { CopyButton } from "./CopyButton";
import { confirmDialog } from "./dialogs";
import { Icon } from "./icons";
import { ReferenceLocalButton, useLocalFiles } from "./LocalFiles";
import { notify, run, errorMessage } from "./notify";
import { plural } from "./plural";
import { VisibleOnly } from "./Visibility";

export const isStored = (a: AttachmentRef): a is StoredAttachment => "hash" in a;
export const attachmentKey = (a: AttachmentRef): string => (isStored(a) ? a.hash : a.local);
/** Whether a stored file can be read: always in the app, in a static export only when the snapshot holds it. */
const fileHere = (hash: string): boolean => !isExport() || inSnapshot(`/attachments/${hash}`);

/** A file just uploaded, not attached yet. */
export interface Uploaded {
  hash: string;
  name: string;
  type: AttachmentType;
  size: number;
  /** A reference to a file on this computer, not an upload (`hash` is empty): only its path is kept. */
  local?: string;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What to add to a note so it shows the file: an image or a link. */
export function attachmentMarkdown(u: Pick<Uploaded, "hash" | "name" | "type">): string {
  const name = u.name.replace(/[[\]\\]/g, "");
  return `${ATTACHMENT_TYPE_INFO[u.type].opens === "image" ? "!" : ""}[${name}](attachment:${u.hash})`;
}

/** The pending files of a composer or editor as entries a strip can show. */
export const uploadedAsRef = (u: Uploaded): AttachmentRef => (u.local ? { local: u.local, name: u.name, by: "", at: "" } : { hash: u.hash, name: u.name, type: u.type, size: u.size, by: "", at: "" });

/** A pending reference to a file on this computer, as a composer keeps it beside its uploads. */
export const localAsUploaded = (l: { local: string; name: string }): Uploaded => ({ hash: "", name: l.name, type: "text", size: 0, local: l.local });

/** The `add` entry of a pending file: an upload by hash, a local reference by path. */
export const addEntry = (u: Uploaded): { hash: string; name: string } | { local: string; name: string } => (u.local ? { local: u.local, name: u.name } : { hash: u.hash, name: u.name });

// ---------------------------------------------------------------- uploading

/** Upload files one after the other; errors are shown (the server's sentence), and the files that were stored are returned. */
export function useUploader(): { upload(files: readonly File[]): Promise<Uploaded[]>; busy: boolean } {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const upload = useCallback(async (files: readonly File[]): Promise<Uploaded[]> => {
    const done: Uploaded[] = [];
    setBusy(true);
    try {
      for (const f of files) {
        try {
          const a = await api.uploadAttachment(f, f.name);
          done.push({ hash: a.hash, name: a.name || f.name, type: a.type, size: a.size });
          if (a.nearCap) notify.info(`Project files: ${formatSize(a.projectBytes)} of ${formatSize(a.capBytes)}.`);
        } catch (e) {
          notify.error(`${f.name}: ${errorMessage(e)}`);
        }
      }
    } finally {
      if (alive.current) setBusy(false);
    }
    return done;
  }, []);
  return { upload, busy };
}

/** The image files of a paste event, named `pasted-image-<yyyymmdd-hhmmss>.png` (more than one in a second get -2, -3, ...). */
export function pastedImages(e: ClipboardEvent | globalThis.ClipboardEvent): File[] {
  const data = e.clipboardData;
  if (!data) return [];
  const found: File[] = [];
  const seen = new Set<File>();
  for (const f of Array.from(data.files ?? []))
    if (f.type.startsWith("image/") && !seen.has(f)) {
      seen.add(f);
      found.push(f);
    }
  if (!found.length)
    for (const it of Array.from(data.items ?? []))
      if (it.kind === "file" && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f && !seen.has(f)) {
          seen.add(f);
          found.push(f);
        }
      }
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return found.map((f, i) => new File([f], `pasted-image-${stamp}${i ? `-${i + 1}` : ""}.png`, { type: f.type }));
}

/** A button that opens the file picker (several files) and uploads what was chosen; `onUploaded` gets the stored files. */
export function AttachButton({
  onUploaded,
  label = "Attach files",
  disabled,
  className = "small",
  testId = "attach-button",
}: {
  onUploaded(files: Uploaded[]): unknown;
  label?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { upload, busy } = useUploader();
  const chosen = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    const done = await upload(files);
    if (done.length) await run(async () => onUploaded(done));
  };
  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} aria-busy={busy} onClick={() => input.current?.click()} data-testid={testId}>
        <Icon name="file" size={12} /> {busy ? "Uploading…" : label}
      </button>
      <input ref={input} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={(e) => void chosen(e)} data-testid="attach-input" />
    </>
  );
}

// ---------------------------------------------------------------- opening a file

type Kind = "image" | "pdf" | "text" | "download";
const TEXT_SHOWN = 500_000;

interface Viewing {
  name: string;
  /** The file's type (as `open` decides it): a download is saved under a name that fits it. */
  type?: AttachmentType;
  kind: "image" | "text";
  url: string;
  text?: string;
  release(): void;
}

/** Save a stored file of `type` from its blob URL, under `name` made to fit the type (shared/attachmentNames.ts
 *  `savedAttachmentName`): a name from a file edited by hand, a note's link text or an image's alt text never saves a
 *  text file as a script or a shortcut. */
function download(url: string, name: string, type: AttachmentType | undefined) {
  const a = document.createElement("a");
  a.href = url;
  a.download = savedAttachmentName(name, type);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Open a stored file: an image or a text file in a dialog, a PDF in a new tab (a download when the browser blocks the tab,
 * and always in a static export), an Office file as a download. The type the server sent decides how the file opens and the
 * name a download is saved under; `type` (the reference's, model data) counts only when the server sent none, and a file of
 * no known type is a download. Render `dialog` once where the opener lives.
 */
export function useAttachmentOpener(): { open(a: { hash: string; name: string; type?: AttachmentType }): Promise<void>; dialog: ReactNode } {
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const viewingRef = useRef<Viewing | null>(null);
  viewingRef.current = viewing;
  useEffect(() => () => viewingRef.current?.release(), []);
  const open = useCallback(async (a: { hash: string; name: string; type?: AttachmentType }) => {
    if (!fileHere(a.hash)) {
      notify.info(SNAPSHOT);
      return;
    }
    let got;
    try {
      got = await acquireAttachment(a.hash);
    } catch (e) {
      notify.error(`${a.name}: ${errorMessage(e)}`);
      return;
    }
    const type = attachmentTypeOfMime(got.blob.type) ?? a.type;
    const kind: Kind = type ? ATTACHMENT_TYPE_INFO[type].opens : "download";
    if (kind === "image") setViewing({ name: a.name, type, kind, url: got.url, release: got.release });
    else if (kind === "text") {
      let text = "";
      try {
        text = await got.blob.text();
      } catch {
        /* shown empty */
      }
      setViewing({
        name: a.name,
        type,
        kind,
        url: got.url,
        text: text.length > TEXT_SHOWN ? `${text.slice(0, TEXT_SHOWN)}\n… (the file goes on; download it to read the rest)` : text,
        release: got.release,
      });
    } else if (kind === "pdf" && !isExport()) {
      const w = window.open(got.url, "_blank");
      if (w) w.opener = null;
      else download(got.url, a.name, type);
      holdForTab(got.release);
    } else {
      download(got.url, a.name, type);
      holdForTab(got.release);
    }
  }, []);
  const close = () => {
    viewing?.release();
    setViewing(null);
  };
  const dialog = viewing && (
    <Modal title={viewing.name} onClose={close} wide testId="attachment-dialog">
      {viewing.kind === "image" ? (
        <div className="att-dialog-body">
          <img className="att-big" src={viewing.url} alt={viewing.name} />
        </div>
      ) : (
        <div className="att-dialog-body">
          <pre className="att-text" tabIndex={0} aria-label={viewing.name} data-testid="attachment-text">
            {viewing.text}
          </pre>
        </div>
      )}
      <div className="modal-actions">
        <button type="button" onClick={() => download(viewing.url, viewing.name, viewing.type)}>
          <Icon name="download" size={12} /> Download
        </button>
      </div>
    </Modal>
  );
  return { open, dialog };
}

// ---------------------------------------------------------------- showing files

const SNAPSHOT = "Not in this snapshot";

/** A thumbnail of a stored image; falls back to a chip when the file cannot be read. */
function Thumb({ a, onOpen }: { a: StoredAttachment; onOpen(): void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const here = fileHere(a.hash);
  useEffect(() => {
    if (!here) return;
    let release: (() => void) | null = null;
    let gone = false;
    acquireAttachment(a.hash).then(
      (got) => {
        if (gone) got.release();
        else {
          release = got.release;
          setUrl(got.url);
        }
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      release?.();
    };
  }, [a.hash, here]);
  if (failed || !here) return <FileChip a={a} onOpen={onOpen} note={!here ? SNAPSHOT : isExport() ? "Cannot be read" : "Missing"} />;
  return (
    <button type="button" className="att-thumb" onClick={onOpen} title={a.name} aria-label={`Open ${a.name}`} data-testid={`attachment-${a.hash}`}>
      {url ? <img src={url} alt={a.name} /> : <span className="muted small">…</span>}
    </button>
  );
}

function FileChip({ a, onOpen, note }: { a: StoredAttachment; onOpen(): void; note?: string }) {
  const here = fileHere(a.hash);
  const opens = ATTACHMENT_TYPE_INFO[a.type].opens;
  // In an export these are saved, not shown: the chip says so before it is pressed.
  const saves = isExport() && here && (opens === "pdf" || opens === "download");
  const size = note ?? formatSize(a.size);
  return (
    <button
      type="button"
      className="att-chip"
      onClick={onOpen}
      title={saves ? `Download ${a.name}` : a.name}
      aria-label={saves ? `Download ${a.name}, ${size}` : undefined}
      data-testid={`attachment-${a.hash}`}
      disabled={!here}
    >
      <Icon name={saves ? "download" : "file"} size={12} />
      <span className="att-name">{a.name}</span>
      <span className="muted small">{size}</span>
    </button>
  );
}

function LocalChip({ a, noOpen }: { a: LocalAttachment; noOpen?: boolean }) {
  const { canOpen } = useLocalFiles();
  return (
    <span className="att-chip att-local" data-testid={`attachment-${a.local}`}>
      <Icon name="file" size={12} />
      <span className="att-name">{a.name}</span>
      {a.name !== a.local && <span className="muted small att-path">{a.local}</span>}
      {canOpen && !noOpen && !isExport() && (
        <button type="button" className="small" onClick={() => void run(() => api.openLocal(a.local))} aria-label={`Open ${a.name} in its app`} data-testid="attachment-open">
          Open
        </button>
      )}
      {!isExport() && <CopyButton text={a.local} label="Copy path" className="small" testId="attachment-copy-path" />}
    </span>
  );
}

/** The files attached to a thing, in order. `onRemove` (when the caller allows it) adds a remove button to each. */
export function AttachmentStrip({
  items,
  onRemove,
  testId = "attachment-strip",
  noOpen,
}: {
  items: readonly AttachmentRef[] | undefined;
  onRemove?(a: AttachmentRef): void | Promise<unknown>;
  testId?: string;
  /** Not saved yet: the server opens only a path some saved reference holds. */
  noOpen?: boolean;
}) {
  const { open, dialog } = useAttachmentOpener();
  if (!items?.length) return null;
  return (
    <>
      <ul className="att-strip" data-testid={testId} aria-label="Attached files">
        {items.map((a, i) => (
          <li key={attachmentKey(a)} className="att-item" data-part={i}>
            {isStored(a) ? (
              ATTACHMENT_TYPE_INFO[a.type].opens === "image" ? (
                <Thumb a={a} onOpen={() => void open(a)} />
              ) : (
                <FileChip a={a} onOpen={() => void open(a)} note={fileHere(a.hash) ? undefined : SNAPSHOT} />
              )
            ) : (
              <LocalChip a={a} noOpen={noOpen} />
            )}
            {onRemove && (
              <button type="button" className="icon att-remove" onClick={() => void onRemove(a)} aria-label={`Remove ${a.name}`} title="Remove" data-testid={`attachment-remove-${attachmentKey(a)}`}>
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      {dialog}
    </>
  );
}

// ---------------------------------------------------------------- in Markdown

/** A stored image named in a note: a small thumbnail that opens larger. */
export function MarkdownImage({ hash, alt }: { hash: string; alt: string }) {
  const { open, dialog } = useAttachmentOpener();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const name = alt || "image";
  const here = fileHere(hash);
  useEffect(() => {
    if (!here) return;
    let release: (() => void) | null = null;
    let gone = false;
    acquireAttachment(hash).then(
      (got) => {
        if (gone) got.release();
        else {
          release = got.release;
          setUrl(got.url);
        }
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      release?.();
    };
  }, [hash, here]);
  if (!here) return <span className="att-missing">[{name}]</span>;
  if (failed)
    return (
      <span className="att-missing">
        [{name}: {isExport() ? "cannot be read" : "missing"}]
      </span>
    );
  return (
    <>
      <button type="button" className="att-md-image" onClick={() => void open({ hash, name })} aria-label={`Open ${name}`} title={name} data-testid={`attachment-${hash}`}>
        {url ? <img src={url} alt={name} /> : <span className="muted small">…</span>}
      </button>
      {dialog}
    </>
  );
}

/** A stored file named in a note: a link-like button that opens it. A file a snapshot does not hold is its name in brackets. */
export function MarkdownAttachment({ hash, children, name }: { hash: string; children: ReactNode; name: string }) {
  const { open, dialog } = useAttachmentOpener();
  if (!fileHere(hash)) return <span className="att-missing">[{children}]</span>;
  return (
    <>
      <button type="button" className="link att-md-link" onClick={() => void open({ hash, name })} data-testid={`attachment-${hash}`}>
        {children}
      </button>
      {dialog}
    </>
  );
}

// ---------------------------------------------------------------- project files

/** "Project files: X MB of 500 MB", and (with edit on main) a way to remove the unused files: nothing refers to them and they
 *  were uploaded more than a day ago (the server decides: a file uploaded since may be waiting for a save). */
export function ProjectFiles({ canClean, version }: { canClean: boolean; version: unknown }) {
  const [usage, setUsage] = useState<AttachmentUsage | null>(null);
  const reload = useCallback(async () => {
    try {
      setUsage(await api.attachmentUsage());
    } catch {
      setUsage(null);
    }
  }, []);
  useEffect(() => {
    if (!isExport()) void reload();
  }, [reload, version]);
  if (isExport() || !usage || (usage.files.length === 0 && usage.totalBytes === 0)) return null;
  const unused = usage.unused.length;
  const clean = async () => {
    const yes = await confirmDialog({
      title: `Remove ${plural(unused, "unused file")}?`,
      message: "These files are attached to nothing and were uploaded more than a day ago. They are deleted from the project's files and cannot be brought back.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!yes) return;
    const done = await run(() => api.removeUnusedAttachments());
    if (done) notify.success(`Removed ${plural(done.removed.length, "file")}.`);
    await reload();
  };
  return (
    <div className="att-usage small" data-testid="attachment-usage">
      <span className={usage.nearCap ? "warning-text" : "muted"}>
        Project files: {formatSize(usage.totalBytes)} of {formatSize(usage.capBytes || ATTACHMENT_PROJECT_MAX_BYTES)}
      </span>
      <VisibleOnly on={!!usage.partial} />
      {canClean && unused > 0 && (
        <button type="button" className="link small" onClick={() => void clean()} data-testid="remove-unused-attachments">
          Remove {plural(unused, "unused file")}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- a section of a panel

/**
 * The "Attachments" section of an element, relationship or diagram panel. `canEdit`: the thing can be changed here
 * (removing needs only this); `canAttach` adds the attach button (the `attach` permission as well).
 * Not there when nothing is attached and nothing can be. A read-only panel disables every control in a section, and a file
 * must still open there, so this section leaves out its own changing controls instead (`plain`).
 */
export function AttachmentsSection({
  target,
  items,
  canEdit,
  canAttach,
  mutate,
  footer,
}: {
  target: { type: "element" | "relationship" | "diagram"; id: string };
  items: readonly AttachmentRef[] | undefined;
  canEdit: boolean;
  canAttach: boolean;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  /** Said at the end of the section: how much room the files of the whole project take. */
  footer?: ReactNode;
}) {
  const readOnly = useReadOnly();
  const edits = canEdit && !readOnly;
  const change = (c: AttachmentChange) => mutate(() => api.setAttachments(target, c));
  const count = items?.length ?? 0;
  if (!count && !edits) return null;
  return (
    <Section title="Attachments" count={count} testId="section-attachments" part="dp.attachments" plain>
      <div className="fields">
        <AttachmentStrip items={items} onRemove={edits ? (a) => change({ remove: [attachmentKey(a)] }) : undefined} />
        {count === 0 && <p className="muted small">Nothing attached.</p>}
        {edits && (
          <div className="att-actions">
            {canAttach && <AttachButton onUploaded={(files) => change({ add: files.map((f) => ({ hash: f.hash, name: f.name })) })} />}
            <ReferenceLocalButton onAdd={(l) => change({ add: [l] })} />
          </div>
        )}
        {footer}
      </div>
    </Section>
  );
}
