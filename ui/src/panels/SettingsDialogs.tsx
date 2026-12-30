import { GAP_OVERLAY } from "../../../src/shared/characteristics";
import { FIGURES, METRIC_FIGURES, METRIC_OVERLAY } from "../../../src/shared/metricFigures";
import { isQuality, MEASURE_MAX, QUALITY } from "../../../src/shared/characteristics";
import { useId, useState } from "react";
import { api } from "../api";
import { Modal, useBusy } from "./formParts";
import { bandRange } from "../colourOverlays";
import { LEVELS, LEVEL_LABEL, SECTIONS, SECTION_LABEL, TAG_DESCRIPTION_MAX, type CharacteristicDef, type CostSettings, type Lens, type Level, type Section, type TagGroup } from "../types";
import { ROLE_HIDES } from "../../../src/shared/hidingWords";
import { confirmDialog } from "../common/dialogs";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";

// Palette chosen so neighbouring values differ in lightness as well as hue.
const PALETTE = ["#d62728", "#ff7f0e", "#2ca02c", "#1f77b4", "#9467bd", "#8c564b", "#e377c2", "#17becf"];

type Mutate = (fn: () => Promise<unknown>) => Promise<boolean>;

/** The ID of the reason below, for the fields it is about. */
const KEEPS_NAMES = "keeps-names";

/** Why nothing that is there can be renamed or removed: what this person's role leaves out may use it, and dp does not say whether it does. */
function KeepsNames({ what }: { what: string }) {
  return (
    <p className="muted small" id={KEEPS_NAMES} data-testid="keeps-names">
      {ROLE_HIDES} So you can add {what} here, and not rename or remove one.
    </p>
  );
}

export function TagGroupEditor({ group, partial = false, onClose, mutate }: { group: TagGroup | null; partial?: boolean; onClose(): void; mutate: Mutate }) {
  /** The person's role leaves something out: the names of a stored group stay as they are (the server refuses it). */
  const keep = partial && !!group;
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [tooLong, setTooLong] = useState(false);
  const descId = useId();
  // The server folds line breaks into spaces, trims, then counts `.length`: so does the count here.
  const descText = description.replace(/[\r\n]+/g, " ").trim();
  // Only a new or changed description is checked and sent: the stored one, however long (a hand edit), stays as it is.
  const descChanged = description !== (group?.description ?? "");
  const over = descChanged && descText.length > TAG_DESCRIPTION_MAX;
  const [values, setValues] = useState(group ? group.values.map((v) => ({ ...v, previousName: v.name })) : [{ name: "", color: PALETTE[0], previousName: null as string | null }]);
  const set = (i: number, patch: object) => setValues(values.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(useChanged([name, description, values]), { scope: "dialog", onDiscard: onClose });
  const cancel = async () => (await confirmLeave()) && onClose();
  const save = () =>
    guard(async () => {
      // Over the limit nothing is sent: the field stays as typed and the sentence shows under it.
      if (over) {
        setTooLong(true);
        return;
      }
      // "" removes the description; without the key the server leaves the stored one as it is.
      const body = { name, ...(descChanged ? { description: descText } : {}), values: values.filter((v) => v.name.trim()) };
      const ok = await mutate(() => (group ? api.updateTagGroup(group.name, body) : api.createTagGroup(body)));
      if (ok) onClose();
    });
  return (
    <Modal title={group ? `Edit tag group` : "New tag group"} onClose={onClose} guard={confirmLeave} spot="tag">
      <label className="field">
        <span>Group name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Risk"
          readOnly={keep}
          aria-describedby={keep ? KEEPS_NAMES : undefined}
          data-testid="tg-name"
          data-part="name"
          autoFocus={!keep}
        />
      </label>
      <label className="field">
        <span>Description</span>
        <input
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            setTooLong(false);
          }}
          placeholder="What the group is for, in one line"
          aria-invalid={tooLong && over ? true : undefined}
          aria-describedby={`${descId}-count${tooLong && over ? ` ${descId}-error` : ""}`}
          data-testid="taggroup-description"
          data-part="description"
        />
      </label>
      <div className={`muted small${over ? " field-error" : ""}`} id={`${descId}-count`} aria-live="polite" data-testid="taggroup-description-count">
        {descText.length} / {TAG_DESCRIPTION_MAX}
      </div>
      {tooLong && over && (
        <div className="field-error" id={`${descId}-error`} role="alert" data-testid="taggroup-description-error">
          A tag group's description is at most {TAG_DESCRIPTION_MAX} characters (yours is {descText.length}).
        </div>
      )}
      <h4>Values</h4>
      <p className="muted small">Each value has a colour; diagrams also print the value as text, so colour is never the only signal.</p>
      {keep && <KeepsNames what="values" />}
      {values.map((v, i) => (
        <div className="row" key={i}>
          <input type="color" value={v.color} onChange={(e) => set(i, { color: e.target.value })} aria-label="Colour" />
          <input
            value={v.name}
            onChange={(e) => set(i, { name: e.target.value })}
            placeholder="Value"
            readOnly={keep && v.previousName !== null}
            aria-describedby={keep && v.previousName !== null ? KEEPS_NAMES : undefined}
            data-testid={`tg-value-${i}`}
            data-part={`value:${i}`}
          />
          {!(keep && v.previousName !== null) && (
            <button className="icon" onClick={() => setValues(values.filter((_, j) => j !== i))} aria-label="Remove value" title="Remove value">
              ×
            </button>
          )}
        </div>
      ))}
      <button data-testid="tg-add-value" onClick={() => setValues([...values, { name: "", color: PALETTE[values.length % PALETTE.length], previousName: null }])}>
        Add value
      </button>
      {group && !keep && <p className="muted small">Removing a value clears it from every object that has it.</p>}
      <div className="modal-actions">
        <button onClick={() => void cancel()}>Cancel</button>
        <button className="primary" onClick={save} disabled={!name.trim()} aria-busy={busy} data-testid="tg-save">
          Save
        </button>
      </div>
    </Modal>
  );
}

export function LensEditor({
  lens,
  tagGroups,
  characteristics,
  onClose,
  mutate,
  onSaved,
}: {
  lens: Lens | null;
  tagGroups: TagGroup[];
  characteristics: CharacteristicDef[];
  onClose(): void;
  mutate: Mutate;
  onSaved(id: string): void;
}) {
  const readOnly = !!lens?.builtin;
  const [draft, setDraft] = useState<Omit<Lens, "id" | "builtin">>(
    lens
      ? { ...lens, name: readOnly ? `${lens.name} copy` : lens.name }
      : {
          name: "",
          visibleLevels: [...LEVELS],
          defaultOverlay: null,
          hiddenTagGroups: [],
          visibleSections: [...SECTIONS],
          showTechnology: true,
          showDescriptions: true,
        },
  );
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(useChanged(draft), { scope: "dialog", onDiscard: onClose });
  const cancel = async () => (await confirmLeave()) && onClose();
  const save = () =>
    guard(async () => {
      let id = lens && !readOnly ? lens.id : "";
      const ok = await mutate(async () => {
        if (lens && !readOnly) await api.updateLens(lens.id, draft);
        else id = (await api.createLens(draft)).id;
      });
      if (ok) {
        onSaved(id);
        onClose();
      }
    });
  return (
    <Modal title={readOnly ? `Duplicate "${lens!.name}"` : lens ? "Edit lens" : "New lens"} onClose={onClose} guard={confirmLeave} spot="lens">
      {readOnly && <p className="muted small">Built-in lenses cannot be changed. Saving creates your own copy.</p>}
      <label className="field">
        <span>Lens name</span>
        <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="lens-name" data-part="name" autoFocus />
      </label>
      <h4>Levels shown in the diagram list (C1 landscape/context, C2 container, C3 component, C4 code)</h4>
      <div className="row wrap">
        {LEVELS.map((l: Level) => (
          <label className="check" key={l}>
            <input
              type="checkbox"
              checked={draft.visibleLevels.includes(l)}
              onChange={() => setDraft({ ...draft, visibleLevels: LEVELS.filter((x) => toggle(draft.visibleLevels, l).includes(x)) })}
              data-testid={`lens-level-${l}`}
            />
            {LEVEL_LABEL[l]}
          </label>
        ))}
      </div>
      <label className="field">
        <span>Overlay turned on by default</span>
        <select value={draft.defaultOverlay ?? ""} onChange={(e) => setDraft({ ...draft, defaultOverlay: e.target.value || null })} data-testid="lens-overlay">
          <option value="">None</option>
          <optgroup label="Tag groups">
            {tagGroups.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Characteristics">
            {characteristics.map((c) => (
              <option key={c.name} value={`@char:${c.name}`}>
                {c.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Gap to what is needed">
            {characteristics.map((c) => (
              <option key={c.name} value={`${GAP_OVERLAY}${c.name}`}>
                {c.name} gap
              </option>
            ))}
          </optgroup>
          <option value="@cost">Cost</option>
          <option value="@tech">Technology</option>
          <option value="@findings">Findings</option>
          <optgroup label="Coupling">
            {METRIC_FIGURES.map((f) => (
              <option key={f} value={`${METRIC_OVERLAY}${f}`}>
                {FIGURES[f].name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {tagGroups.length > 0 && (
        <>
          <h4>Hidden tag groups</h4>
          <div className="row wrap">
            {tagGroups.map((g) => (
              <label className="check" key={g.name}>
                <input type="checkbox" checked={draft.hiddenTagGroups.includes(g.name)} onChange={() => setDraft({ ...draft, hiddenTagGroups: toggle(draft.hiddenTagGroups, g.name) })} />
                {g.name}
              </label>
            ))}
          </div>
        </>
      )}
      <h4>Sections shown for each object</h4>
      <div className="row wrap">
        {SECTIONS.map((sec: Section) => (
          <label className="check" key={sec}>
            <input
              type="checkbox"
              checked={draft.visibleSections.includes(sec)}
              onChange={() => setDraft({ ...draft, visibleSections: SECTIONS.filter((x) => toggle(draft.visibleSections, sec).includes(x)) })}
              data-testid={`lens-section-${sec}`}
            />
            {SECTION_LABEL[sec]}
          </label>
        ))}
      </div>
      <p className="muted small">Also controls which badges (notes, tradeoffs, usage, sensitive, code) appear on boxes.</p>
      <h4>On each box</h4>
      <label className="check">
        <input type="checkbox" checked={draft.showTechnology} onChange={(e) => setDraft({ ...draft, showTechnology: e.target.checked })} />
        Show type and technology
      </label>
      <label className="check">
        <input type="checkbox" checked={draft.showDescriptions} onChange={(e) => setDraft({ ...draft, showDescriptions: e.target.checked })} />
        Show descriptions
      </label>
      <p className="muted small">
        A lens sets defaults for an audience. It does not restrict access: every diagram stays reachable. What a role cannot see is set under People and permissions, on the Roles tab.
      </p>
      <div className="modal-actions">
        {lens && !readOnly && (
          <button
            className="danger"
            onClick={async () => {
              if ((await confirmDialog({ title: `Delete the lens "${lens.name}"?`, confirmLabel: "Delete", danger: true })) && (await mutate(() => api.deleteLens(lens.id)))) {
                onSaved("engineer");
                onClose();
              }
            }}
          >
            Delete lens
          </button>
        )}
        <span className="spacer" />
        <button onClick={() => void cancel()}>Cancel</button>
        <button className="primary" onClick={save} disabled={!draft.name.trim() || draft.visibleLevels.length === 0} aria-busy={busy} data-testid="lens-save">
          {readOnly ? "Save copy" : "Save"}
        </button>
      </div>
    </Modal>
  );
}

/** The list of architecture characteristics objects can be rated on. */
export function CharacteristicsEditor({ items, partial = false, onClose, mutate }: { items: CharacteristicDef[]; partial?: boolean; onClose(): void; mutate: Mutate }) {
  /** The person's role leaves something out: the names that are there stay (the server refuses it). */
  const kept = (r: { previousName: string | null }) => partial && r.previousName !== null;
  const [rows, setRows] = useState(items.map((c) => ({ ...c, previousName: c.name as string | null })));
  const [tried, setTried] = useState(false);
  const set = (i: number, patch: object) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  /** The category an entry has when it is no quality: the one it had, unless that says "quality". */
  const otherCategory = (previousName: string | null) => {
    const was = items.find((c) => c.name === previousName);
    return was && !isQuality(was) ? (was.category ?? "") : "";
  };
  // An added entry with nothing in it is nothing. One without a name that says more would go, with its ratings, without a word.
  const nameless = (r: (typeof rows)[number]) => !r.name.trim() && (r.previousName !== null || !!r.description.trim() || !!r.measure?.trim() || isQuality(r));
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(useChanged(rows), { scope: "dialog", onDiscard: onClose });
  const cancel = async () => (await confirmLeave()) && onClose();
  const save = () =>
    guard(async () => {
      if (rows.some(nameless)) return setTried(true);
      if (await mutate(() => api.setCharacteristics(rows.filter((r) => r.name.trim())))) onClose();
    });
  return (
    <Modal title="Architecture characteristics" onClose={onClose} guard={confirmLeave} spot="chars">
      <p className="muted small">
        Objects are rated 1–5 on these (1: weak, 5: one of its strongest features), the scale Richards &amp; Ford use for architecture styles. When you rename one, its ratings, its lenses and the
        expected impacts of decisions follow. When you remove one, its ratings and needed stars are deleted, and decisions that name it get a finding.
      </p>
      {partial && <KeepsNames what="characteristics" />}
      <p className="muted small" id="char-quality-hint">
        A quality is something that diagrams do not show, such as Extensibility. Qualities are grouped at the end of the table.
      </p>
      {rows.map((r, i) => (
        <div className="stack char-def" key={i} data-part={i}>
          <div className="row">
            <label className="field">
              <span>Name</span>
              <input
                value={r.name}
                onChange={(e) => set(i, { name: e.target.value })}
                placeholder="e.g. Observability"
                readOnly={kept(r)}
                aria-describedby={kept(r) ? KEEPS_NAMES : undefined}
                aria-invalid={(tried && nameless(r)) || undefined}
                data-testid={`char-name-${i}`}
                data-part="name"
              />
            </label>
            {!kept(r) && (
              <button className="icon" aria-label={`Remove ${r.name || "this entry"}`} title="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                ×
              </button>
            )}
          </div>
          {tried && nameless(r) && (
            <span className="error-text small" role="alert">
              {r.previousName ? `"${r.previousName}" needs a name. To delete it with its ratings, press Remove.` : "This entry needs a name."}
            </span>
          )}
          <label className="field">
            <span>What it means here (optional)</span>
            <input value={r.description} onChange={(e) => set(i, { description: e.target.value })} className="small" data-part="description" />
          </label>
          <label className="field">
            <span>How it is measured (optional)</span>
            <input value={r.measure ?? ""} onChange={(e) => set(i, { measure: e.target.value })} className="small" maxLength={MEASURE_MAX} data-part="measure" data-testid={`char-measure-${i}`} />
          </label>
          <label className="char-check">
            <input
              type="checkbox"
              checked={isQuality(r)}
              onChange={(e) => set(i, { category: e.target.checked ? QUALITY : otherCategory(r.previousName) })}
              aria-describedby="char-quality-hint"
              data-testid={`char-quality-${i}`}
            />
            Quality
          </label>
        </div>
      ))}
      {/* Everything is sent: an entry that takes the name of one just removed must not get back what that one said. */}
      <button onClick={() => setRows([...rows, { name: "", description: "", category: "", measure: "", previousName: null }])} data-testid="char-add">
        Add characteristic
      </button>
      <div className="modal-actions">
        <button onClick={() => void cancel()}>Cancel</button>
        <button className="primary" onClick={save} aria-busy={busy} data-testid="char-save">
          Save
        </button>
      </div>
    </Modal>
  );
}

/** Currency and the monthly-cost bands used to colour objects. */
export function CostSettingsEditor({ settings, onClose, mutate }: { settings: CostSettings; onClose(): void; mutate: Mutate }) {
  const [draft, setDraft] = useState<CostSettings>(structuredClone(settings));
  const setBand = (i: number, patch: object) => setDraft({ ...draft, bands: draft.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const [busy, guard] = useBusy();
  const confirmLeave = useUnsavedGuard(useChanged(draft), { scope: "dialog", onDiscard: onClose });
  const cancel = async () => (await confirmLeave()) && onClose();
  const save = () =>
    guard(async () => {
      if (await mutate(() => api.setCostSettings(draft))) onClose();
    });
  return (
    <Modal title="Cost settings" onClose={onClose} guard={confirmLeave} spot="cost">
      <label className="field">
        <span>Currency (ISO code, e.g. USD, EUR, GBP)</span>
        <input value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase() })} maxLength={3} data-part="currency" data-testid="cost-currency" />
      </label>
      <h4>Bands by monthly total</h4>
      <p className="muted small">An object's total includes everything inside it. Each band's limit is its highest amount; the last band has no limit.</p>
      {draft.bands.map((b, i) => (
        <div className="row" key={i}>
          <input type="color" value={b.color} onChange={(e) => setBand(i, { color: e.target.value })} aria-label="Colour" />
          <input value={b.name} onChange={(e) => setBand(i, { name: e.target.value })} placeholder="Band name" data-part={`band:${i}`} />
          {i < draft.bands.length - 1 ? (
            <input type="number" min={0} value={b.max ?? 0} onChange={(e) => setBand(i, { max: Number(e.target.value) })} aria-label="Up to (monthly)" style={{ width: 100 }} />
          ) : (
            <span className="muted small" style={{ width: 100 }}>
              no limit
            </span>
          )}
          <span className="muted small" style={{ width: 110 }}>
            {bandRange(i, draft)}
          </span>
          <button
            className="icon"
            aria-label="Remove band"
            title="Remove band"
            disabled={draft.bands.length <= 1}
            onClick={() => {
              const bands = draft.bands.filter((_, j) => j !== i);
              bands[bands.length - 1] = { ...bands[bands.length - 1], max: null };
              setDraft({ ...draft, bands });
            }}
          >
            ×
          </button>
        </div>
      ))}
      <button
        onClick={() => {
          const bands = [...draft.bands];
          const last = bands[bands.length - 1];
          const prevMax = bands.length > 1 ? (bands[bands.length - 2].max ?? 0) : 0;
          bands[bands.length - 1] = { ...last, max: prevMax ? prevMax * 2 : 100 };
          bands.push({ name: "New band", max: null, color: "#a855f7" });
          setDraft({ ...draft, bands });
        }}
      >
        Add band
      </button>
      <div className="modal-actions">
        <button onClick={() => void cancel()}>Cancel</button>
        <button className="primary" onClick={save} aria-busy={busy} data-testid="cost-save">
          Save
        </button>
      </div>
    </Modal>
  );
}
