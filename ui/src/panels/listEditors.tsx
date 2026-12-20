/** The shared list editors of the property panels: rows edited in place (notes, details, trade-offs,
 *  usage, sensitive data, connections, examples) and the value lists (characteristics, cost). */
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { confirmDeleteRelationship } from "../common/dialogs";
import { AttachButton, attachmentMarkdown, pastedImages, useUploader } from "../common/Attachments";
import { Icon } from "../common/icons";
import { RATING_COLORS, formatMoney, isRated, nearestRating } from "../colourOverlays";
import { TagInput, TextField, useBusy } from "./formParts";
import {
  type AppState,
  KIND_LABEL,
  type CharacteristicDef,
  type CostItem,
  type DetailTable,
  type ElementSummary,
  type Rating,
  type Relationship,
  type SensitiveItem,
  type Tradeoff,
  type Usage,
} from "../types";
import { sameKeys, type Common } from "./panelProps";
import { SAMPLE_MAX, sampleTooLong } from "../../../src/shared/samples";
import { trimSample } from "../../../src/shared/text";

// ------------------------------------------------------------------ small editors

/** A list of rows edited in place. Rows are saved when a field loses focus or a choice is made. */
export function Rows<T extends object>({
  rows,
  blank,
  onSave,
  render,
  addLabel,
  testId,
}: {
  rows: T[];
  blank: T;
  onSave(rows: T[]): void;
  render(row: T, set: (patch: Partial<T>, commit?: boolean) => void, commit: () => void): React.ReactNode;
  addLabel: string;
  testId: string;
}) {
  const [draft, setDraftState] = useState<T[]>(rows);
  // Saves read the latest rows from this ref: a field can lose focus before React re-renders
  // after its last keystroke, and saving from the render's copy would drop that keystroke.
  const latest = useRef<T[]>(rows);
  const setDraft = (next: T[]) => {
    latest.current = next;
    setDraftState(next);
  };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Do not replace rows while one of them is being edited: a refresh from the previous save can
    // arrive between keystrokes and would undo what was just typed. The next save brings it back.
    const active = document.activeElement;
    if (active && box.current?.contains(active) && active.matches("input, textarea, select")) return;
    latest.current = rows;
    setDraftState(rows);
  }, [rows]);
  const update = (i: number, patch: Partial<T>, commit = false) => {
    const next = latest.current.map((r, j) => (j === i ? { ...r, ...patch } : r));
    setDraft(next);
    if (commit) onSave(next);
  };
  return (
    <div data-testid={testId} ref={box}>
      {draft.map((r, i) => (
        <div className="rowed" key={i}>
          {render(
            r,
            (patch, commit) => update(i, patch, commit),
            () => onSave(latest.current),
          )}
          <button
            className="icon edit-only"
            aria-label="Remove"
            title="Remove"
            onClick={() => {
              // Also here, not only in the model: a row that was never saved (still blank) has nothing to save, and must go too.
              const next = latest.current.filter((_, j) => j !== i);
              setDraft(next);
              onSave(next);
            }}
          >
            ×
          </button>
        </div>
      ))}
      <button className="edit-only" onClick={() => setDraft([...latest.current, { ...blank }])} data-testid={`${testId}-add`}>
        {addLabel}
      </button>
    </div>
  );
}

export function NotesEditor({ value, onSave, canAttach = false }: { value: string; onSave(v: string): void; canAttach?: boolean }) {
  const { upload } = useUploader();
  return (
    <TextField
      label=""
      value={value}
      multiline
      rows={5}
      placeholder="Free-form notes about this object…"
      onCommit={onSave}
      testId="field-notes"
      onPasteFiles={
        canAttach
          ? (e, insert) => {
              const images = pastedImages(e);
              if (!images.length) return false;
              void upload(images).then((done) => done.length && insert(done.map(attachmentMarkdown).join("\n")));
              return true;
            }
          : undefined
      }
      tools={canAttach ? (insert) => <AttachButton onUploaded={(files) => insert(files.map(attachmentMarkdown).join("\n"))} label="Attach a file to the note" /> : undefined}
    />
  );
}

const DETAIL_TEMPLATES: Record<string, DetailTable> = {
  "Connection details": {
    title: "Connection",
    columns: ["Setting", "Value"],
    rows: [
      ["Host", ""],
      ["Port", ""],
      ["Database / service", ""],
      ["Credentials", "Where the secret is kept (do not type passwords)"],
    ],
  },
  Columns: { title: "Table", columns: ["Column", "Type", "Nullable", "Notes"], rows: [["", "", "", ""]] },
  "Blank table": { title: "Details", columns: ["Name", "Value"], rows: [["", ""]] },
};

/** Free tables of extra information: connection details, a database's columns, anything tabular. */
export function DetailsEditor({ tables, onSave }: { tables: DetailTable[]; onSave(t: DetailTable[]): void }) {
  const [draft, setDraftState] = useState<DetailTable[]>(tables);
  // As in `Rows`: saves read the latest tables from this ref, and a refresh does not replace a cell that is being typed in.
  const latest = useRef<DetailTable[]>(tables);
  const setDraft = (next: DetailTable[]) => {
    latest.current = next;
    setDraftState(next);
  };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active && box.current?.contains(active) && active.matches("input, textarea, select")) return;
    latest.current = tables;
    setDraftState(tables);
  }, [tables]);
  const set = (i: number, t: DetailTable) => setDraft(latest.current.map((x, j) => (j === i ? t : x)));
  const commit = (next = latest.current) => {
    // Shown at once, saved only when it differs from the model (removing a row that was never saved changes nothing there).
    setDraft(next);
    if (!sameKeys(next, tables)) onSave(next);
  };
  return (
    <div data-testid="details" ref={box}>
      <p className="muted small edit-only">Do not store passwords or keys here; name where they are kept.</p>
      {draft.map((t, i) => (
        <div className="detail-table" key={i} data-testid={`detail-${i}`}>
          <div className="row">
            <input className="detail-title" value={t.title} onChange={(e) => set(i, { ...t, title: e.target.value })} onBlur={() => commit()} aria-label="Table title" />
            <button className="icon edit-only" aria-label="Remove table" title="Remove table" onClick={() => commit(draft.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
          <table>
            <thead>
              <tr>
                {t.columns.map((c, k) => (
                  <th key={k}>
                    <input value={c} onChange={(e) => set(i, { ...t, columns: t.columns.map((x, m) => (m === k ? e.target.value : x)) })} onBlur={() => commit()} aria-label="Column name" />
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, k) => (
                    <td key={k}>
                      <input value={cell} onChange={(e) => set(i, { ...t, rows: t.rows.map((x, m) => (m === ri ? x.map((y, n) => (n === k ? e.target.value : y)) : x)) })} onBlur={() => commit()} />
                    </td>
                  ))}
                  <td>
                    <button
                      className="icon edit-only"
                      aria-label="Remove row"
                      title="Remove row"
                      onClick={() => commit(draft.map((x, j) => (j === i ? { ...t, rows: t.rows.filter((_, m) => m !== ri) } : x)))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row edit-only">
            <button onClick={() => set(i, { ...t, rows: [...t.rows, t.columns.map(() => "")] })} data-testid={`detail-${i}-add-row`}>
              + Row
            </button>
            <button onClick={() => commit(draft.map((x, j) => (j === i ? { ...t, columns: [...t.columns, "New column"], rows: t.rows.map((r) => [...r, ""]) } : x)))}>+ Column</button>
          </div>
        </div>
      ))}
      <label className="field inline edit-only">
        <span>Add</span>
        <select value="" onChange={(e) => e.target.value && commit([...draft, structuredClone(DETAIL_TEMPLATES[e.target.value])])} data-testid="detail-template">
          <option value="">Table…</option>
          {Object.keys(DETAIL_TEMPLATES).map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function TradeoffsEditor({ rows, onSave }: { rows: Tradeoff[]; onSave(r: Tradeoff[]): void }) {
  return (
    <Rows<Tradeoff>
      rows={rows}
      blank={{ kind: "benefit", text: "" }}
      onSave={(r) =>
        !sameKeys(
          r.filter((x) => x.text.trim()),
          rows,
        ) && onSave(r)
      }
      addLabel="+ Add tradeoff"
      testId="tradeoffs"
      render={(r, set, commit) => (
        <>
          <select value={r.kind} onChange={(e) => set({ kind: e.target.value as Tradeoff["kind"] }, true)} aria-label="Kind">
            <option value="benefit">Benefit</option>
            <option value="cost">Cost</option>
            <option value="risk">Risk</option>
          </select>
          <input value={r.text} placeholder="What is the tradeoff?" onChange={(e) => set({ text: e.target.value })} onBlur={commit} />
        </>
      )}
    />
  );
}

export function UsageEditor({ rows, frequencies, onSave }: { rows: Usage[]; frequencies: string[]; onSave(r: Usage[]): void }) {
  return (
    <Rows<Usage>
      rows={rows}
      blank={{ users: "", frequency: "daily", volume: "" }}
      onSave={(r) =>
        !sameKeys(
          r.filter((x) => x.users.trim()),
          rows,
        ) && onSave(r)
      }
      addLabel="+ Add user group"
      testId="usage"
      render={(r, set, commit) => (
        <div className="stack">
          <input value={r.users} placeholder="Who uses it?" onChange={(e) => set({ users: e.target.value })} onBlur={commit} />
          <div className="row">
            <select value={r.frequency} onChange={(e) => set({ frequency: e.target.value }, true)} aria-label="How often">
              {frequencies.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <input value={r.volume ?? ""} placeholder="Volume (optional)" onChange={(e) => set({ volume: e.target.value })} onBlur={commit} />
          </div>
        </div>
      )}
    />
  );
}

export function SensitiveEditor({ rows, levels, onSave }: { rows: SensitiveItem[]; levels: string[]; onSave(r: SensitiveItem[]): void }) {
  return (
    <Rows<SensitiveItem>
      rows={rows}
      blank={{ item: "", level: "confidential" }}
      onSave={(r) =>
        !sameKeys(
          r.filter((x) => x.item.trim()),
          rows,
        ) && onSave(r)
      }
      addLabel="+ Add sensitive item"
      testId="sensitive"
      render={(r, set, commit) => (
        <>
          <input value={r.item} placeholder="Document or information" onChange={(e) => set({ item: e.target.value })} onBlur={commit} />
          <select value={r.level} onChange={(e) => set({ level: e.target.value }, true)} aria-label="Level">
            {levels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </>
      )}
    />
  );
}

/**
 * The relationships coming into or going out of an element. Clicking a name reveals that element.
 * When the shown version can be changed, a row's description and technology are edited in place, a row can be
 * deleted, and a new relationship can be added from here. The other end of an existing relationship cannot be
 * changed (the model has no such edit): delete the row and add a new one instead.
 */
export function ConnectionList({
  title,
  direction,
  rels,
  other,
  inside,
  self,
  state,
  onReveal,
  testId,
  editable = false,
  showTechnology = true,
  mutate,
}: {
  title: string;
  direction: "incoming" | "outgoing";
  rels: Relationship[];
  other(r: Relationship): string;
  inside(r: Relationship): string;
  self: ElementSummary;
  state: AppState;
  onReveal(id: string): void;
  testId: string;
  /** The shown version can be changed (not `state.readOnly`). */
  editable?: boolean;
  showTechnology?: boolean;
  mutate?: Common["mutate"];
}) {
  const byId = new Map(state.elements.map((e) => [e.id, e]));
  const canEdit = editable && !!mutate;
  return (
    <div className="connections" data-testid={testId}>
      <h4>
        {title} <span className="count">{rels.length}</span>
      </h4>
      {rels.length === 0 && <div className="empty-note">None</div>}
      <ul>
        {rels.map((r) => (
          <ConnectionRow
            key={r.id}
            r={r}
            otherId={other(r)}
            via={inside(r) !== self.id ? (byId.get(inside(r))?.name ?? inside(r)) : null}
            state={state}
            onReveal={onReveal}
            editable={canEdit}
            showTechnology={showTechnology}
            mutate={mutate}
          />
        ))}
      </ul>
      {canEdit && <AddConnection direction={direction} self={self} state={state} mutate={mutate} />}
    </div>
  );
}

function ConnectionRow({
  r,
  otherId,
  via,
  state,
  onReveal,
  editable,
  showTechnology,
  mutate,
}: {
  r: Relationship;
  otherId: string;
  via: string | null;
  state: AppState;
  onReveal(id: string): void;
  editable: boolean;
  showTechnology: boolean;
  mutate?: Common["mutate"];
}) {
  const [editing, setEditing] = useState(false);
  const o = state.elements.find((e) => e.id === otherId);
  const save = (patch: object) => mutate?.(() => api.updateRelationship(r.id, patch));
  return (
    <li>
      <div className="connection-head">
        <button className="link" onClick={() => onReveal(otherId)} title="Show this element">
          {o?.name ?? otherId}
        </button>
        {editable && (
          <span className="connection-tools">
            <button
              className="ghost icon"
              onClick={() => setEditing(!editing)}
              aria-pressed={editing}
              title={editing ? "Done editing" : "Edit this relationship"}
              aria-label={`Edit the relationship with ${o?.name ?? otherId}`}
              data-testid={`edit-connection-${r.id}`}
            >
              ✎
            </button>
            <button
              className="ghost icon danger-text"
              onClick={() => {
                void confirmDeleteRelationship().then((yes) => yes && mutate?.(() => api.deleteRelationship(r.id)));
              }}
              title="Delete this relationship"
              aria-label={`Delete the relationship with ${o?.name ?? otherId}`}
              data-testid={`delete-connection-${r.id}`}
            >
              <Icon name="close" size={13} />
            </button>
          </span>
        )}
      </div>
      {editing && editable ? (
        <div className="connection-edit">
          <TextField label="Description" value={r.description} onCommit={(v) => void save({ description: v })} testId={`connection-description-${r.id}`} />
          {showTechnology && (
            <TagInput label="Technology / protocol" value={r.technologies} suggestions={state.technologies} onChange={(v) => void save({ technology: v })} testId={`connection-technology-${r.id}`} />
          )}
          {via && <div className="muted small">via {via}</div>}
          <button className="ghost small" onClick={() => setEditing(false)} data-testid={`connection-done-${r.id}`}>
            Done
          </button>
        </div>
      ) : (
        <div className="muted small">
          {r.description}
          {r.technologies.length > 0 && ` [${r.technologies.join(", ")}]`}
          {via && <> · via {via}</>}
        </div>
      )}
    </li>
  );
}

/** "Add incoming" / "Add outgoing": pick the other element (type to filter) and say what the relationship does. */
function AddConnection({ direction, self, state, mutate }: { direction: "incoming" | "outgoing"; self: ElementSummary; state: AppState; mutate: Common["mutate"] }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState("");
  const [description, setDescription] = useState("");
  const [busy, run] = useBusy();
  // The model refuses a relationship between an element and its own parent or child, so those are not offered.
  const blocked = new Set([self.id]);
  for (let id: string | null | undefined = self.parentId; id; id = state.elements.find((e) => e.id === id)?.parentId) blocked.add(id);
  const inside = new Set([self.id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of state.elements)
      if (e.parentId && inside.has(e.parentId) && !inside.has(e.id)) {
        inside.add(e.id);
        grew = true;
      }
  }
  for (const id of inside) blocked.add(id);
  const byId = new Map(state.elements.map((e) => [e.id, e]));
  const label = (e: ElementSummary) => {
    const parent = e.parentId ? byId.get(e.parentId) : null;
    return `${e.name} · ${KIND_LABEL[e.kind]}${parent ? ` in ${parent.name}` : ""}`;
  };
  const q = filter.trim().toLowerCase();
  const options = state.elements
    .filter((e) => !blocked.has(e.id) && (e.kind === "person" || e.kind === "softwareSystem" || e.kind === "container" || e.kind === "component"))
    .filter((e) => !q || label(e).toLowerCase().includes(q))
    .sort((a, b) => label(a).localeCompare(label(b)));
  const chosen = options.some((e) => e.id === picked) ? picked : (options[0]?.id ?? "");
  const word = direction === "incoming" ? "Add incoming" : "Add outgoing";
  const close = () => {
    setOpen(false);
    setFilter("");
    setPicked("");
    setDescription("");
  };
  if (!open)
    return (
      <button
        className="ghost small add-connection"
        onClick={() => setOpen(true)}
        title={direction === "incoming" ? "Add a relationship from another element to this one" : "Add a relationship from this element to another one"}
        data-testid={`add-${direction}`}
      >
        + {word}
      </button>
    );
  const submit = () =>
    void run(async () => {
      const body = direction === "incoming" ? { sourceId: chosen, destinationId: self.id, description } : { sourceId: self.id, destinationId: chosen, description };
      if (await mutate(() => api.createRelationship(body))) close();
    });
  return (
    <div
      className="connection-add"
      data-testid={`add-${direction}-form`}
      onKeyDown={(e) => {
        // Enter in a field adds the connection, as the Add button does (a button keeps its own Enter).
        if (e.key !== "Enter" || (e.target as HTMLElement).tagName === "BUTTON" || !chosen || busy) return;
        e.preventDefault();
        submit();
      }}
    >
      <label className="field">
        <span>{direction === "incoming" ? "From" : "To"}</span>
        <input type="text" value={filter} placeholder="Type to filter…" onChange={(e) => setFilter(e.target.value)} data-testid={`add-${direction}-filter`} autoFocus />
        <select
          value={chosen}
          onChange={(e) => setPicked(e.target.value)}
          size={Math.min(5, Math.max(2, options.length))}
          aria-label={direction === "incoming" ? "Element it comes from" : "Element it goes to"}
          data-testid={`add-${direction}-other`}
        >
          {options.map((e) => (
            <option key={e.id} value={e.id}>
              {label(e)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Description</span>
        <input type="text" value={description} placeholder="Uses" onChange={(e) => setDescription(e.target.value)} data-testid={`add-${direction}-description`} />
      </label>
      <div className="row">
        <button className="primary small" disabled={!chosen || busy} aria-busy={busy} onClick={submit} data-testid={`add-${direction}-submit`}>
          Add
        </button>
        <button className="ghost small" onClick={close} data-testid={`add-${direction}-cancel`}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ value lists (characteristics, cost)

/** A typed rating: empty clears it, a number is sent as a number; null when the text is not a number. */
function parseTypedRating(raw: string): { value: number | undefined } | null {
  const v = raw.trim();
  if (v === "") return { value: undefined };
  const n = Number(v);
  return Number.isFinite(n) ? { value: n } : null;
}

const BAD_RATING = "Type a number from 1 to 5 in steps of 0.25.";

export function CharacteristicsEditor({ rows, defs, onSave }: { rows: Rating[]; defs: CharacteristicDef[]; onSave(r: Rating[]): void | Promise<boolean> }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Fields whose text the browser could not read as a number (a number field then reports an empty value).
  const [bad, setBad] = useState<Record<string, boolean>>({});
  useEffect(() => setNotes(Object.fromEntries(rows.map((r) => [r.name, r.note ?? ""]))), [rows]);
  useEffect(() => {
    setTyped(Object.fromEntries(rows.map((r) => [r.name, r.rating === undefined ? "" : String(r.rating)])));
    setBad({});
  }, [rows]);
  const put = async (name: string, patch: Partial<Rating>) => {
    // With the notes and ratings as typed: a value saved on blur just before (a click on a star or Driving blurs the field first) is not in
    // `rows` yet, and a save built from `rows` alone would take it out again.
    const now = rows.map((r) => {
      let out = r;
      if (notes[r.name] !== undefined && notes[r.name] !== (r.note ?? "")) out = { ...out, note: notes[r.name] };
      const p = bad[r.name] || typed[r.name] === undefined ? null : parseTypedRating(typed[r.name]);
      if (p && p.value !== r.rating) out = { ...out, rating: p.value };
      return out;
    });
    const has = now.some((r) => r.name === name);
    const saved = await onSave(has ? now.map((r) => (r.name === name ? { ...r, ...patch } : r)) : [...now, { name, ...patch }]);
    // A refused save: the fields show what is stored again, so the refused value is not sent with the next save.
    if (saved === false) {
      setTyped(Object.fromEntries(rows.map((r) => [r.name, r.rating === undefined ? "" : String(r.rating)])));
      setBad({});
    }
  };
  const unrated = defs.filter((d) => !rows.some((r) => r.name === d.name));
  const order = new Map(defs.map((d, i) => [d.name, i]));
  const sorted = [...rows].sort((a, b) => (order.get(a.name) ?? 99) - (order.get(b.name) ?? 99));
  return (
    <div data-testid="characteristics">
      {sorted.map((r) => {
        // The star that shows as current (a quarter rating shows as its nearest whole one); clicking it clears the rating.
        const near = isRated(r.rating) ? nearestRating(r.rating) : undefined;
        return (
          <div className="char-row" key={r.name}>
            <div className="row">
              <span className="char-name" title={defs.find((d) => d.name === r.name)?.description}>
                {r.name}
              </span>
              <span className="stars" role="radiogroup" aria-label={`${r.name} rating`}>
                {[1, 2, 3, 4, 5].map((v) => (
                  <button
                    key={v}
                    className={`star${near !== undefined && near >= v ? " on" : ""}`}
                    style={near !== undefined && near >= v ? { color: RATING_COLORS[near] } : undefined}
                    onClick={() => put(r.name, { rating: near === v ? undefined : v })}
                    role="radio"
                    aria-checked={near === v}
                    aria-label={`${v} of 5`}
                    title={`${v} of 5`}
                    data-testid={`rate-${r.name}-${v}`}
                  >
                    ★
                  </button>
                ))}
              </span>
              <input
                type="number"
                min={1}
                max={5}
                step={0.25}
                className="small rating-value"
                style={{ width: 64, flex: "none" }}
                value={typed[r.name] ?? ""}
                aria-label={`${r.name} rating`}
                data-testid={`rating-value-${r.name}`}
                aria-invalid={bad[r.name] || undefined}
                aria-describedby={bad[r.name] ? `rating-bad-${r.name}` : undefined}
                onChange={(e) => {
                  setTyped({ ...typed, [r.name]: e.target.value });
                  setBad({ ...bad, [r.name]: e.target.validity.badInput });
                }}
                onBlur={() => {
                  if (bad[r.name]) return; // text that is not a number: say so and send nothing
                  const p = parseTypedRating(typed[r.name] ?? "");
                  if (p && p.value !== r.rating) put(r.name, { rating: p.value });
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <button
                className={`tiny${r.driving ? " on" : ""}`}
                onClick={() => put(r.name, { driving: !r.driving })}
                title="A driving characteristic: one this object must be good at"
                aria-pressed={!!r.driving}
              >
                Driving
              </button>
              <button className="icon edit-only" aria-label={`Remove ${r.name}`} title={`Remove ${r.name}`} onClick={() => onSave(rows.filter((x) => x.name !== r.name))}>
                ×
              </button>
            </div>
            {bad[r.name] && (
              <p className="error-text small" role="alert" id={`rating-bad-${r.name}`} data-testid={`rating-bad-${r.name}`}>
                {BAD_RATING}
              </p>
            )}
            <input
              className={`small${notes[r.name] ? "" : " edit-only"}`}
              value={notes[r.name] ?? ""}
              placeholder="Why this rating? (optional)"
              onChange={(e) => setNotes({ ...notes, [r.name]: e.target.value })}
              onBlur={() => (notes[r.name] ?? "") !== (r.note ?? "") && put(r.name, { note: notes[r.name] })}
            />
          </div>
        );
      })}
      {unrated.length > 0 && (
        <select className="edit-only" value="" onChange={(e) => e.target.value && put(e.target.value, { rating: 3 })} data-testid="char-add-rating">
          <option value="">+ Rate a characteristic…</option>
          {unrated.map((d) => (
            <option key={d.name} value={d.name} title={d.description}>
              {d.name}
            </option>
          ))}
        </select>
      )}
      <p className="muted small edit-only">1: weak · 5: one of its strongest features. Driving: one it must be good at.</p>
    </div>
  );
}

/** Monthly cost line items; the total of a system or container includes everything inside it. */
export function CostEditor({ element, currency, onSave }: { element: ElementSummary; currency: string; onSave(r: CostItem[]): void }) {
  const inside = Math.round((element.costRollup - element.costTotal) * 100) / 100;
  return (
    <div data-testid="cost">
      <Rows<CostItem>
        rows={element.cost}
        blank={{ item: "", monthly: 0, note: "" }}
        onSave={(r) =>
          !sameKeys(
            r.filter((x) => x.item.trim()),
            element.cost,
          ) && onSave(r.filter((x) => x.item.trim() || x.monthly))
        }
        addLabel="+ Add cost line"
        testId="cost-rows"
        render={(r, set, commit) => (
          <div className="stack">
            <div className="row">
              <input value={r.item} placeholder="What (e.g. 3 VMs, licence)" onChange={(e) => set({ item: e.target.value })} onBlur={commit} />
              <input
                type="number"
                min={0}
                step="any"
                value={r.monthly}
                onChange={(e) => set({ monthly: Number(e.target.value) })}
                onBlur={commit}
                aria-label={`Monthly cost in ${currency}`}
                style={{ width: 90, flex: "none" }}
              />
            </div>
            <input className="small" value={r.note ?? ""} placeholder="Note (optional)" onChange={(e) => set({ note: e.target.value })} onBlur={commit} />
          </div>
        )}
      />
      <div className="cost-sum small">
        <div>
          This object: <strong>{formatMoney(element.costTotal, currency)}/mo</strong>
        </div>
        {inside > 0 && (
          <div>
            Inside it: {formatMoney(inside, currency)}/mo · Total: <strong>{formatMoney(element.costRollup, currency)}/mo</strong>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The message for a sample that is too long, or null (RUN-01), as the server would say it: a new or changed sample is refused when it is
 * longer than SAMPLE_MAX after cleaning (`trim`: `trimSample`, or `trimNewlines` for a flow step), and a sample equal to the stored one is
 * kept however long. `what` names its holder: "this relationship", `stage "Parse"`, "step 2". Pure.
 */
export function sampleProblem(v: string, stored: string, what: string, trim: (s: string) => string = trimSample): string | null {
  const t = trim(v);
  return t.length > SAMPLE_MAX && t !== trim(stored) ? sampleTooLong(what, t.length) : null;
}

/** Editors for a sample payload and its format (relationship or stage). */
export function ExampleFields({
  example,
  format,
  onSave,
  testId,
  label = "Example data",
  what = "this relationship",
  trim = trimSample,
}: {
  example: string;
  format: string;
  onSave(patch: { example?: string; format?: string }): void;
  testId?: string;
  label?: string;
  /** Who holds the sample, as the server names it in its refusal: "this relationship" or `stage "Parse"`. */
  what?: string;
  trim?(s: string): string;
}) {
  return (
    <>
      <TextField label="Data format" value={format} placeholder="e.g. JSON event, CSV row, SQL" onCommit={(v) => onSave({ format: v })} testId={testId && `${testId}-format`} />
      <TextField
        label={label}
        value={example}
        multiline
        rows={6}
        placeholder='e.g. {"user_id": 42, "event": "login"}'
        onCommit={(v) => onSave({ example: v })}
        check={(v) => sampleProblem(v, example, what, trim)}
        testId={testId}
      />
    </>
  );
}
