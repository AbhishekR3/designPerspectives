/**
 * Reference notes (Wave 3): a curated library of patterns and anti-patterns, one Markdown file each. In a project the page
 * covers the diagram and shows the project's notes with the hub's; on the hub page (`#/reference`) it shows and edits the
 * hub's own. The notes are kept beside the model (no drafts, no undo), so a change is saved at once. Each note has an address
 * (referenceRoute.ts), so Back and Forward go from note to note, and a rule of the Rules page can link to one.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { ruleDef } from "../../../src/shared/rules";
import { api } from "../api";
import { rulesOfNote } from "../common/rulesText";
import { confirmDialog } from "../common/dialogs";
import { Icon } from "../common/icons";
import { Markdown } from "../common/Markdown";
import { errorMessage, notify } from "../common/notify";
import { confirmScope } from "../common/unsavedRegistry";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { TagInput } from "../panels/formParts";
import { noteAt, noteOfHash, notePage, readNote } from "./referenceRoute";
import { REFERENCE_KIND_LABEL, REFERENCE_KINDS, type ReferenceEntry, type ReferenceEntryInput, type ReferenceKind, type ReferenceListResponse, type ReferenceSummary } from "../types";
import { EmptyNote, EmptyPage } from "../common/Empty";

const EXPLAIN = "Pattern and anti-pattern write-ups in our own words, with book and page references.";

const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

interface Props {
  /** `project`: over the diagram (the project's notes with the hub's). `hub`: the hub page (the hub's notes only). */
  mode: "project" | "hub";
  /** Closes the page (project mode). */
  onClose?(): void;
  /** The server is read-only, or this is a snapshot: no editing. */
  readOnly?: boolean;
  /** The note of the address (see referenceRoute.ts), or null for the list. */
  at: string | null;
  /** Go to a note, or to the list. `saved`: the page goes there by itself after a change, so nothing is asked; `replace`: the address it leaves is no more. */
  onAt(at: string | null, o?: { saved?: boolean; replace?: boolean }): void;
  /** Show a rule on the Rules page; absent where there is none (a hub's own page, a static export). */
  onOpenRule?(rule: string): void;
  /** A form that stands in the place of what this page shows is left, which asks first when something is typed in it. Set while the page is there; the answer: whether it is gone. */
  leaveForm?: MutableRefObject<(() => Promise<boolean>) | null>;
}

/** The hub's own page (`#/reference`), which keeps its address itself. */
export function HubReferencePage({ readOnly }: { readOnly: boolean }) {
  const [at, setAt] = useState(() => noteOfHash(window.location.hash));
  useEffect(() => {
    const on = () => setAt(noteOfHash(window.location.hash));
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  const go: Props["onAt"] = (next, o = {}) => {
    if (next === at) return;
    window.history[o.replace ? "replaceState" : "pushState"](null, "", `#/${notePage(next)}`);
    setAt(next);
  };
  return <ReferencePage mode="hub" readOnly={readOnly} at={at} onAt={go} />;
}

export function ReferencePage({ mode, onClose, readOnly = false, at, onAt, onOpenRule, leaveForm }: Props) {
  const hub = mode === "hub";
  const [list, setList] = useState<ReferenceListResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ReferenceKind | "">("");
  const [entry, setEntry] = useState<ReferenceEntry | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  /** The form that is open: for a new note, or for this one, whatever the address shows by the time it is saved. */
  const [editing, setEditing] = useState<ReferenceEntry | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);

  const load = useCallback(async () => {
    try {
      setList(await (hub ? api.hubReference() : api.reference()));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [hub]);
  useEffect(() => void load(), [load]);

  const slug = at === null ? null : readNote(at).slug;
  // Only a hub's note that the project replaced asks for its scope: any other is what the plain route gives (and what a static export holds).
  const scope = at !== null && readNote(at).hub ? "hub" : undefined;
  useEffect(() => {
    if (!slug) return void (setEntry(null), setEntryError(null));
    let live = true;
    (hub ? api.hubReferenceEntry(slug) : api.referenceEntry(slug, scope)).then(
      (e) => live && (setEntry(e), setEntryError(null)),
      (e) => live && (setEntry(null), setEntryError(errorMessage(e))),
    );
    return () => {
      live = false;
    };
  }, [slug, scope, hub, list]);

  // A note reached by its address (a link of another page, Back, Forward) takes the focus at its heading once it is there; one picked
  // in the list leaves the focus in the list, and its title is read out.
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState("");
  const here = useRef<string | null>(null);
  const focusNext = useRef(false);
  const picked = useRef(false);
  const hadEntry = useRef(false);
  const shownAt = useRef(at);
  useEffect(() => {
    // Back, Forward or a link: the address says what is shown, and that is no form (one with something typed was asked about).
    if (shownAt.current !== at) setEditing(null);
    shownAt.current = at;
    focusNext.current = at !== null && here.current !== at;
    here.current = null;
  }, [at]);
  useEffect(() => {
    if (!entry) {
      // Back on the list: what had the focus is gone with the note. When the page has just opened, the app sees to the focus.
      if (hadEntry.current && shownAt.current === null && document.activeElement === document.body) heading.current?.focus();
      return;
    }
    hadEntry.current = true;
    if (focusNext.current) title.current?.focus();
    else if (picked.current) setSaid(`${entry.title} is shown.`);
    focusNext.current = picked.current = false;
  }, [entry]);
  const pick = (next: string) => {
    if (next === at) return;
    here.current = next;
    picked.current = true;
    setSaid("");
    onAt(next);
  };
  /** Close the form: the focus goes back to the button that opened it, once that is there again. */
  const closeEditor = () => {
    const from = editing === "new" ? "reference-new" : "reference-edit";
    setEditing(null);
    window.setTimeout(() => document.activeElement === document.body && root.current?.querySelector<HTMLElement>(`[data-testid="${from}"]`)?.focus(), 0);
  };

  useEffect(() => {
    if (!leaveForm) return;
    leaveForm.current = async () => {
      if (!editing) return true;
      if (!(await confirmScope("page:reference"))) return false;
      flushSync(() => setEditing(null));
      return true;
    };
    return () => void (leaveForm.current = null);
  });

  const canEdit = !readOnly && !!list && (hub ? list.canEditHub : list.canEdit);
  const explain = canEdit ? `${EXPLAIN} Edit or delete them freely.` : EXPLAIN;
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (list?.entries ?? []).filter(
        (e) => (!kind || e.kind === kind) && (!q || e.title.toLowerCase().includes(q) || e.tags.some((t) => t.toLowerCase().includes(q)) || e.summary.toLowerCase().includes(q)),
      ),
    [list, q, kind],
  );

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      notify.error(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (input: ReferenceEntryInput): Promise<string | null> => {
    if (!editing) return null;
    try {
      const saved =
        editing === "new" ? await (hub ? api.addHubReference(input) : api.addReference(input)) : await (hub ? api.updateHubReference(editing.slug, input) : api.updateReference(editing.slug, input));
      setEditing(null);
      onAt(noteAt(saved), { saved: true });
      // The form is gone with its Save button: the focus goes to the note.
      focusNext.current = true;
      await load();
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  };

  const addStarters = () =>
    void run(async () => {
      const before = list?.starters.added ?? 0;
      const r = await (hub ? api.addHubReferenceStarters() : api.addReferenceStarters());
      setList(r);
      notify.success(`Added ${r.starters.added - before} starter ${r.starters.added - before === 1 ? "entry" : "entries"}.`);
      // The button is gone.
      heading.current?.focus();
    });

  const remove = async () => {
    if (!entry) return;
    const yes = await confirmDialog({ title: `Delete "${entry.title}"?`, message: "The note and its file are removed. This cannot be undone.", confirmLabel: "Delete", danger: true });
    if (!yes) return;
    if (await run(() => (hub ? api.deleteHubReference(entry.slug) : api.deleteReference(entry.slug)))) {
      onAt(null, { saved: true, replace: true });
      setSaid("The note is deleted.");
      heading.current?.focus();
      await load();
    }
  };

  const copyToProject = () => {
    if (!entry) return;
    void run(async () => {
      onAt(noteAt(await api.copyReferenceFromHub(entry.slug)), { saved: true });
      // The button is gone: the focus goes to the note, which is the project's now.
      focusNext.current = true;
      await load();
    });
  };

  // Escape: close the editor (the editor asks first when there are unsaved changes), else the page.
  const editorEscape = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("[role=dialog], [data-typing]")) return;
      if (editing) editorEscape.current?.();
      else if (onClose) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, onClose]);

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button.dec-item") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    e.preventDefault();
  };

  const total = list?.entries.length ?? 0;
  const starterLeft = list ? list.starters.total - list.starters.added : 0;
  const empty = !!list && total === 0 && !(list.unreadable?.length ?? 0);

  return (
    <div ref={root} className={`page ref-page${hub ? " ref-page-hub" : ""}`} data-testid="reference-page">
      <header className="page-head">
        {!hub && (
          <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="reference-close">
            <Icon name="back" size={14} /> Diagram
          </button>
        )}
        <h1 ref={heading} tabIndex={-1}>
          Reference notes <span className="muted">{total}</span>
        </h1>
        <span className="muted small page-sub">{hub ? "Shared by every project in this hub" : "Patterns and anti-patterns"}</span>
        <span className="grow" />
        {canEdit && (
          <>
            {starterLeft > 0 && (
              <button onClick={addStarters} disabled={busy} data-testid="reference-starters">
                Add starter entries ({starterLeft})
              </button>
            )}
            <button
              className={editing !== null || (empty && starterLeft > 0) ? undefined : "primary"}
              onClick={() => setEditing("new")}
              disabled={busy || editing !== null}
              title={editing === null ? undefined : "Save or cancel the note that is open first"}
              data-testid="reference-new"
            >
              <Icon name="plus" size={14} /> New note
            </button>
          </>
        )}
      </header>
      <div className="dec-layout">
        <aside className="dec-list" aria-label="Reference notes">
          <div className="dec-filters">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, tags, summary"
              aria-label="Search reference notes"
              data-testid="reference-search"
            />
            <select value={kind} onChange={(e) => setKind(e.target.value as ReferenceKind | "")} aria-label="Kind" data-testid="reference-kind">
              <option value="">All kinds</option>
              {REFERENCE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {REFERENCE_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          {loadError && <p className="error-text pad">{loadError}</p>}
          {!list && !loadError && <p className="muted pad">Loading…</p>}
          {list?.off && (
            <p className="error-text pad" data-testid="reference-off">
              {list.off}
            </p>
          )}
          {list && (list.unreadable?.length ?? 0) + (list.hubUnreadable?.length ?? 0) > 0 && (
            <p className="error-text pad" data-testid="reference-unreadable">
              Some files cannot be read: {[...(list.unreadable ?? []), ...(list.hubUnreadable ?? [])].map((u) => u.file).join(", ")}. Fix them in a text editor; they are not changed here.
            </p>
          )}
          <ul className="dec-items" ref={listRef} onKeyDown={onListKey} data-testid="reference-list">
            {shown.map((e) => (
              <li key={`${e.scope}:${e.slug}`}>
                <ListRow e={e} on={editing !== "new" && noteAt(e) === at} hubPage={hub} onSelect={() => !editing && pick(noteAt(e))} />
              </li>
            ))}
            {list && total > 0 && shown.length === 0 && (
              <EmptyNote as="li" pad>
                No note matches.
              </EmptyNote>
            )}
          </ul>
        </aside>
        <section className="dec-detail">
          <p className="visually-hidden" role="status" data-testid="reference-said">
            {said}
          </p>
          {entryError && (
            <p className="error-text" role="alert">
              {entryError}
            </p>
          )}
          {empty && !editing && (
            <EmptyPage
              title="No reference notes yet"
              picture="document"
              testId="reference-empty"
              actions={
                canEdit &&
                starterLeft > 0 && (
                  <button className="primary" onClick={addStarters} disabled={busy} data-testid="reference-starters-empty">
                    Add starter entries ({starterLeft})
                  </button>
                )
              }
            >
              {explain}
            </EmptyPage>
          )}
          {!empty && !editing && !entry && !entryError && (
            <div className="dec-intro">
              <h2>Reference notes</h2>
              <p className="muted">{explain}</p>
              <p className="muted">Pick a note on the left to read it.</p>
            </div>
          )}
          {editing && <ReferenceEditor key={editing === "new" ? "new" : editing.slug} entry={editing === "new" ? null : editing} onSave={save} onClose={closeEditor} escapeRef={editorEscape} />}
          {!editing && entry && (
            <EntryView
              e={entry}
              canEdit={canEdit}
              hubPage={hub}
              busy={busy}
              onEdit={() => setEditing(entry)}
              onDelete={() => void remove()}
              onCopy={copyToProject}
              replaced={!hub && !!list?.entries.some((x) => x.scope === "hub" && x.slug === entry.slug && x.overridden)}
              onOpenOwn={() => onAt(entry.slug)}
              projectCanEdit={!hub && !readOnly && !!list?.canEdit}
              title={title}
              onOpenRule={onOpenRule}
            />
          )}
        </section>
      </div>
    </div>
  );
}

function ListRow({ e, on, hubPage, onSelect }: { e: ReferenceSummary; on: boolean; hubPage: boolean; onSelect(): void }) {
  return (
    <button className={`dec-item ref-item${on ? " on" : ""}${e.overridden ? " ref-dim" : ""}`} onClick={onSelect} aria-current={on ? "true" : undefined} data-testid={`reference-${e.scope}-${e.slug}`}>
      <span className="dec-item-top">
        <span className="dec-item-title">{e.title}</span>
        <span className="grow" />
        <span className="muted small">{REFERENCE_KIND_LABEL[e.kind]}</span>
      </span>
      {!hubPage && e.scope === "hub" && <span className="ref-badge">Hub</span>}
      {e.overridesHub && <span className="ref-badge">Overrides the hub&apos;s entry</span>}
      {e.overridden && <span className="muted small">Replaced by this project&apos;s entry</span>}
      {e.tags.length > 0 && <span className="muted small">{e.tags.join(", ")}</span>}
    </button>
  );
}

function EntryView({
  e,
  canEdit,
  hubPage,
  busy,
  projectCanEdit,
  onEdit,
  onDelete,
  onCopy,
  replaced,
  onOpenOwn,
  title,
  onOpenRule,
}: {
  e: ReferenceEntry;
  canEdit: boolean;
  hubPage: boolean;
  busy: boolean;
  projectCanEdit: boolean;
  onEdit(): void;
  onDelete(): void;
  onCopy(): void;
  /** A hub's note that the project's own note of the same name is used instead of. */
  replaced: boolean;
  onOpenOwn(): void;
  title: React.RefObject<HTMLHeadingElement | null>;
  onOpenRule?(rule: string): void;
}) {
  const rules = rulesOfNote(e);
  const sections: { id: string; heading: string; text: string }[] = [
    { id: "known:summary", heading: "Summary", text: e.summary },
    { id: "known:signs", heading: "Signs to look for", text: e.signs },
    { id: "known:why", heading: e.whyHeading, text: e.why },
    { id: "known:instead", heading: "What to do instead", text: e.instead },
    { id: "known:example", heading: "Example", text: e.example },
    { id: "known:notes", heading: "My notes", text: e.notes },
    ...e.extra.map((x, i) => ({ id: `extra:${i}`, heading: x.heading, text: x.body })),
  ];
  const hubEntryInProject = !hubPage && e.scope === "hub";
  return (
    <article className="dec-record ref-entry" data-spot={`reference:${e.slug}`} data-testid="reference-entry">
      <div className="dec-record-top">
        <span className="muted">{REFERENCE_KIND_LABEL[e.kind]}</span>
        {e.scope === "hub" && !hubPage && <span className="ref-badge">Hub</span>}
        {e.overridesHub && <span className="ref-badge">Overrides the hub&apos;s entry</span>}
        {e.check && <span className="ref-badge">Pre-selected for review</span>}
        <span className="grow" />
        {canEdit && !hubEntryInProject && (
          <>
            <button className="small" onClick={onEdit} data-testid="reference-edit">
              <Icon name="edit" size={14} /> Edit
            </button>
            <button className="small ghost icon" onClick={onDelete} title="Delete this note" aria-label="Delete this note" data-testid="reference-delete">
              <Icon name="trash" size={14} />
            </button>
          </>
        )}
      </div>
      <h2 className="dec-title" ref={title} tabIndex={-1} data-part="title">
        {e.title}
      </h2>
      {hubEntryInProject && (
        <div className="ref-hubnote" data-testid="reference-hub-note">
          {replaced ? (
            <>
              <span>This note belongs to the hub. This project has its own note, which is used instead.</span>
              <button className="small" onClick={onOpenOwn} data-testid="reference-open-own">
                Open this project&apos;s note
              </button>
            </>
          ) : (
            <>
              <span>This note belongs to the hub. Copy it to this project to change it here.</span>
              {projectCanEdit && (
                <button className="small" onClick={onCopy} disabled={busy} data-testid="reference-copy">
                  Copy to this project
                </button>
              )}
            </>
          )}
        </div>
      )}
      <dl className="dec-meta">
        {e.tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd data-part="tags">{e.tags.join(", ")}</dd>
          </>
        )}
        {e.characteristics.length > 0 && (
          <>
            <dt>Characteristics</dt>
            <dd data-part="characteristics">{e.characteristics.join(", ")}</dd>
          </>
        )}
        {rules.known.length + rules.unknown.length > 0 && (
          <>
            <dt>Rules</dt>
            <dd data-testid="reference-rules">
              <ul className="ref-sources">
                {rules.known.map((r) => (
                  <li key={r}>
                    {onOpenRule ? (
                      <button className="link" onClick={() => onOpenRule(r)} title={`${r}: show it on the Rules page`} data-testid={`reference-rule-${r}`}>
                        {ruleDef(r).title}
                      </button>
                    ) : (
                      <span title={r}>{ruleDef(r).title}</span>
                    )}
                  </li>
                ))}
                {rules.unknown.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {e.sources.length > 0 && (
          <>
            <dt>Sources</dt>
            <dd>
              <ul className="ref-sources">
                {e.sources.map((s, i) => (
                  <li key={s} data-part={`sources:${i}`}>
                    {s}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>File</dt>
        <dd>
          <code>
            {e.scope === "hub" ? "reference/" : "architecture/reference/"}
            {e.slug}.md
          </code>
        </dd>
      </dl>
      {e.intro.trim() && <Markdown text={e.intro} links className="ref-section" part="intro" />}
      {sections
        .filter((s) => s.text.trim())
        .map((s) => (
          <section key={s.id} className="ref-section" aria-label={s.heading} data-part={s.id.replace(/^known:/, "")}>
            <h3>{s.heading}</h3>
            <Markdown text={s.text} links />
          </section>
        ))}
    </article>
  );
}

const SECTION_FIELDS: { k: "summary" | "signs" | "why" | "instead" | "example" | "notes" | "intro"; label: string }[] = [
  { k: "intro", label: "Introduction (before the first heading)" },
  { k: "summary", label: "Summary" },
  { k: "signs", label: "Signs to look for" },
  { k: "why", label: "Why it hurts / helps" },
  { k: "instead", label: "What to do instead" },
  { k: "example", label: "Example" },
  { k: "notes", label: "My notes" },
];

function ReferenceEditor({
  entry,
  onSave,
  onClose,
  escapeRef,
}: {
  entry: ReferenceEntry | null;
  onSave(i: ReferenceEntryInput): Promise<string | null>;
  onClose(): void;
  escapeRef: React.MutableRefObject<(() => void) | null>;
}) {
  const [f, setF] = useState(() => ({
    title: entry?.title ?? "",
    kind: (entry?.kind ?? "anti-pattern") as ReferenceKind,
    tags: entry?.tags ?? [],
    characteristics: entry?.characteristics ?? [],
    sources: (entry?.sources ?? []).join("\n"),
    rules: (entry?.rules ?? []).join(", "),
    check: entry?.check ?? false,
    whyHeading: (entry?.whyHeading ?? "Why it hurts") as "Why it hurts" | "Why it helps",
    intro: entry?.intro ?? "",
    summary: entry?.summary ?? "",
    signs: entry?.signs ?? "",
    why: entry?.why ?? "",
    instead: entry?.instead ?? "",
    example: entry?.example ?? "",
    notes: entry?.notes ?? "",
  }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const confirmLeave = useUnsavedGuard(useChanged(f), { scope: "page:reference", message: "This note has changes that are not saved.", onDiscard: onClose });
  escapeRef.current = async () => {
    if (await confirmLeave()) onClose();
  };
  const input = (): ReferenceEntryInput => ({
    title: f.title,
    kind: f.kind,
    tags: f.tags,
    characteristics: f.characteristics,
    sources: lines(f.sources),
    rules: f.rules
      .split(/[,\n]/)
      .map((x) => x.trim())
      .filter(Boolean),
    check: f.check,
    whyHeading: f.whyHeading,
    intro: f.intro,
    summary: f.summary,
    signs: f.signs,
    why: f.why,
    instead: f.instead,
    example: f.example,
    notes: f.notes,
  });
  const submit = async () => {
    if (busy || !f.title.trim()) return;
    setBusy(true);
    const err = await onSave(input());
    setBusy(false);
    setError(err);
  };
  return (
    <form
      className="dec-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
          e.preventDefault();
          void submit();
        }
      }}
      data-testid="reference-editor"
    >
      <div className="dec-record-top">
        <span className="muted">{entry ? "Editing" : "New note"}</span>
        <span className="grow" />
        <button
          type="button"
          className="ghost"
          onClick={async () => {
            if (await confirmLeave()) onClose();
          }}
          data-testid="reference-cancel"
        >
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !f.title.trim()} data-testid="reference-save">
          Save
        </button>
      </div>
      {error && (
        <p className="error-text" role="alert" data-testid="reference-error">
          {error}
        </p>
      )}
      <label className="field">
        <span>Title</span>
        <input autoFocus value={f.title} onChange={(e) => set("title", e.target.value)} data-testid="reference-title" />
      </label>
      <label className="field">
        <span>Kind</span>
        <select value={f.kind} onChange={(e) => set("kind", e.target.value as ReferenceKind)} data-testid="reference-kind-field">
          {REFERENCE_KINDS.map((k) => (
            <option key={k} value={k}>
              {REFERENCE_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <TagInput label="Tags" value={f.tags} suggestions={[]} placeholder="Add a tag…" onChange={(v) => set("tags", v)} testId="reference-tags" />
      <TagInput label="Characteristics" value={f.characteristics} suggestions={[]} placeholder="Add a characteristic…" onChange={(v) => set("characteristics", v)} testId="reference-characteristics" />
      <label className="field">
        <span>Sources (one per line)</span>
        <textarea rows={3} value={f.sources} onChange={(e) => set("sources", e.target.value)} data-testid="reference-sources" />
      </label>
      <label className="field">
        <span>Rules (comma separated)</span>
        <input value={f.rules} onChange={(e) => set("rules", e.target.value)} />
      </label>
      <label className="field row">
        <input type="checkbox" checked={f.check} onChange={(e) => set("check", e.target.checked)} />
        <span>Pre-selected for review</span>
      </label>
      <label className="field">
        <span>Heading of the &ldquo;why&rdquo; section</span>
        <select value={f.whyHeading} onChange={(e) => set("whyHeading", e.target.value as "Why it hurts" | "Why it helps")}>
          <option>Why it hurts</option>
          <option>Why it helps</option>
        </select>
      </label>
      {SECTION_FIELDS.map((s) => (
        <label key={s.k} className="field">
          <span>{s.k === "why" ? f.whyHeading : s.label}</span>
          <textarea rows={s.k === "intro" ? 2 : 5} value={f[s.k]} onChange={(e) => set(s.k, e.target.value)} data-testid={`reference-field-${s.k}`} />
        </label>
      ))}
      <p className="muted small">A section may not contain a line that starts with # or ##. Use ### or deeper headings.</p>
    </form>
  );
}
