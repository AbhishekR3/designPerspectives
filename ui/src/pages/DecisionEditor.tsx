/**
 * The fields of a decision (REC-04), one part at a time: each opens where its text stands (`DecisionDocument.tsx`), and a save sends that part
 * alone. A long text and what has several fields have Save and Cancel; a part of one line is saved when it is left, as a cell of the Model
 * page is.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { api, type MadeIn } from "../api";
import { ReferenceLocalButton } from "../common/LocalFiles";
import { AttachButton, AttachmentStrip, attachmentKey, uploadedAsRef, type Uploaded } from "../common/Attachments";
import { errorMessage, notify } from "../common/notify";
import { confirmDialog } from "../common/dialogs";
import { conditionLines, conditionTriggers, DECISION_PARTS, looksSecret, partWhat, renamedIn, SECRET_WARNING, type DecisionPartId } from "../common/decisionText";
import { saveByLeaving } from "../common/leaveField";
import { NOTHING_TO_SAVE } from "../common/saveShortcut";
import { dialogOpen, TagInput } from "../panels/formParts";
import { Icon } from "../common/icons";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { impactItems, impactProblem, impactRows, newImpactRow, untouched } from "../common/impactText";
import { ImpactFields } from "./ImpactFields";
import { objectName } from "../common/objectName";
import { namedRules, withRule } from "../common/followText";
import { ruleTitle } from "../common/rulesText";
import { COMPLIANCE_RULES } from "../../../src/shared/compliance";
import { isRuleId, RULE_CATEGORY_LABEL, ruleDef, type RuleId } from "../../../src/shared/rules";
import {
  DECISION_KIND_INFO,
  DECISION_KINDS,
  type AppState,
  type AttachmentChange,
  type Decision,
  DECISION_LINK_KINDS,
  type ChecklistItem,
  type DecisionAlternative,
  type DecisionKind,
  type DecisionLink,
  type DecisionLinkKind,
  type DecisionTrigger,
} from "../types";

const LINK_LABEL: Record<DecisionLinkKind, string> = { web: "Web page", code: "File in the repository", local: "File on this computer" };
const LINK_PLACEHOLDER: Record<DecisionLinkKind, string> = { web: "https://…", code: "src/payments/api.ts", local: "~/specs/design.pdf" };
/** What is sent for a link row: trimmed, and lines only on a code link. */
const cleanLink = (l: DecisionLink): DecisionLink => {
  const out: DecisionLink = { title: l.title.trim(), kind: l.kind, target: l.target.trim(), note: l.note.trim() };
  if (l.kind === "code" && l.lines && l.lines.from > 0) out.lines = { from: l.lines.from, to: l.lines.to >= l.lines.from ? l.lines.to : l.lines.from };
  return out;
};

/** What a save sends: the fields of one part, and the attachments as a change (never the list itself). */
export type DecisionBody = Partial<Omit<Decision, "attachments">> & { attachments?: AttachmentChange };

/** The document around an open part. */
export interface PartHost {
  d: Decision;
  state: AppState;
  all: Decision[];
  /** The checklist's items (the assumptions can be cited). */
  items: ChecklistItem[];
  onChecklistChanged(): void;
  /** The project and the version shown now: a save asks for them before its first wait. */
  at(): MadeIn;
  /**
   * Save fields of the decision, where `at` says. `base`: the decision as the person knew it when they changed them. False when it was refused, or when somebody
   * else changed the same meanwhile and the person goes back to the field: then `base` is what is there now.
   */
  save(at: MadeIn, base: RefObject<Decision>, body: DecisionBody): Promise<boolean>;
  /** The part is done. `back`: the focus goes to the button that opened it. */
  close(part: DecisionPartId, back: boolean): void;
  /** Set to what Escape does in the open part. */
  escapeRef: RefObject<(() => void) | null>;
  /** The save that runs, if one does: whether the part is done after it. Another part opens only then. */
  pending: RefObject<Promise<boolean> | null>;
}
interface PartProps {
  host: PartHost;
  part: DecisionPartId;
}

/** Runs `fn` when no pointer is down: a field that goes while a button below it is pressed would move the button away from under the pointer. */
function useAfterPress(): (fn: () => void) => void {
  const pressed = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    const down = () => void (pressed.current = true);
    const up = () => {
      pressed.current = false;
      const fn = waiting.current;
      waiting.current = null;
      if (fn) window.setTimeout(fn);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  return (fn) => (pressed.current ? void (waiting.current = fn) : fn());
}

/**
 * The form of one part. `line`: it is saved when it is left, and with Enter; Escape brings the old text back. Else it has Save and Cancel, and
 * leaving it does nothing. `make` gives what is sent, or in words why it cannot be (null: its fields say so themselves).
 */
function PartForm({
  host,
  part,
  line = false,
  changed,
  texts,
  typed,
  make,
  children,
}: PartProps & {
  line?: boolean;
  changed: boolean;
  /** All that was typed, for the warning about a text that looks like a secret. */
  texts: unknown;
  /** The one text of the part: it can be copied when it could not be saved and its field is gone. */
  typed?: string;
  make(): DecisionBody | string | null | Promise<DecisionBody | string | null>;
  children: ReactNode;
}) {
  const base = useRef(host.d);
  const [busy, setBusy] = useState(false);
  /** It is stored: the part closes, but not under a pointer that is down (`useAfterPress`). */
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLFormElement>(null);
  const running = useRef(false);
  const afterPress = useAfterPress();
  // A tag that was half typed is added as its field is left: what is saved is what is there after that.
  const live = useRef({ changed, make });
  live.current = { changed, make };
  // A line is saved by leaving it, so its save asks nothing. A longer text counts as unsaved until it is stored: its save can still fail.
  const confirmLeave = useUnsavedGuard(changed && !saved && !(line && busy), {
    scope: "page:decisions",
    message: "This decision has changes that are not saved.",
    about: `decision:${host.d.id}`,
    save: () => submit(true),
    onDiscard: () => host.close(part, false),
  });
  const cancel = async () => (line || (await confirmLeave())) && host.close(part, true);
  useEffect(() => {
    const { escapeRef } = host;
    escapeRef.current = () => void cancel();
    return () => void (escapeRef.current = null);
  });
  const focusField = useCallback(() => {
    // The first that takes it: the field for a file is there and not shown. A button that removes something only when there is no field.
    const all = (what: string) => [...(box.current?.querySelectorAll<HTMLElement>(what) ?? [])];
    const at = [...all('textarea, input:not([type="checkbox"]), select'), ...all("button")].find((x) => (x.focus(), document.activeElement === x));
    // A long text goes on at its end; a short one is mostly written anew.
    if (at instanceof HTMLTextAreaElement && !line) at.setSelectionRange(at.value.length, at.value.length);
    else if (at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && at.type === "text")) at.select();
  }, [line]);
  useLayoutEffect(focusField, [focusField]);

  const send = async (back: boolean): Promise<boolean> => {
    const at = host.at();
    const body = await live.current.make();
    setProblem(typeof body === "string" ? body : null);
    if (typeof body === "string") focusField();
    if (body === null || typeof body === "string") return false;
    // A line has no Save button for the warning to stand beside: it comes as a question.
    const warn = line && looksSecret(body);
    if (warn && !(await confirmDialog({ title: "Save this text?", message: SECRET_WARNING, confirmLabel: "Save all the same", cancelLabel: "Go back", startOnCancel: true }))) {
      focusField();
      if (!box.current) notify.error("This text was not saved.");
    } else if (await host.save(at, base, body)) {
      // At once: whoever waited for this save looks right after it whether something is unsaved.
      flushSync(() => setSaved(true));
      if (back) host.close(part, true);
      else afterPress(() => host.close(part, false));
      return true;
    }
    if (!box.current && typed?.trim()) notify.offerTyped(typed);
    return false;
  };
  const submit = (back: boolean) => {
    if (running.current) return;
    if (!live.current.changed) return back ? host.close(part, true) : afterPress(() => host.close(part, false));
    running.current = true;
    setBusy(true);
    host.pending.current = send(back).finally(() => {
      running.current = false;
      host.pending.current = null;
      setBusy(false);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    const t = e.target as HTMLElement;
    if (e.nativeEvent.isComposing) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (t.closest('[aria-modal="true"]')) return;
      saveByLeaving(t);
      // After what leaving the field added is there.
      window.setTimeout(() => (live.current.changed ? submit(true) : notify.success(NOTHING_TO_SAVE)));
    } else if (e.key === "Enter" && line && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && (!t.closest(".chips") || !t.value.trim())) {
      e.preventDefault();
      submit(true);
    }
  };

  return (
    <form
      ref={box}
      className={`dec-fields${line ? " line" : ""}`}
      aria-label={`${DECISION_PARTS[part].what[0]!.toUpperCase()}${partWhat(part, host.d).slice(1)}`}
      data-own-save
      // A line that is being saved has no guard any more, and its save begins with a look at what is stored: a reload waits for it.
      data-unsaved={line && busy && changed && !saved ? "true" : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        if (!dialogOpen()) submit(true);
      }}
      onKeyDown={onKeyDown}
      // The "×" of a tag leaves the focus where it is, also in a browser that gives a pressed button none.
      onMouseDown={(e) => line && e.target instanceof Element && e.target.closest("button") && e.preventDefault()}
      onBlur={(e) => {
        if (!line || e.currentTarget.contains(e.relatedTarget)) return;
        // Ctrl/Cmd+S leaves the field and enters it again in one go (`saveByLeaving`): a microtask runs after both.
        queueMicrotask(() => {
          if (box.current && !box.current.contains(document.activeElement) && !dialogOpen()) submit(false);
        });
      }}
      data-testid="decision-editor"
    >
      {children}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {!line && looksSecret(texts) && (
        <p className="warn-note" role="status" data-testid="decision-secret-warning">
          <Icon name="warning" size={14} /> {SECRET_WARNING}
        </p>
      )}
      {!line && (
        <div className="row end">
          <button type="button" className="ghost" onClick={() => void cancel()} data-testid="decision-cancel">
            Cancel
          </button>
          {/* Not disabled while it saves: a disabled button would lose the focus. */}
          <button type="submit" aria-disabled={busy || undefined} data-testid="decision-save">
            Save
          </button>
        </div>
      )}
    </form>
  );
}

// ------------------------------------------------------------------ one text

/** The height of a long text, for a browser that does not fit the field to it by itself. */
const rowsFor = (text: string) =>
  Math.min(
    20,
    Math.max(
      4,
      text.split("\n").reduce((n, l) => n + 1 + Math.floor(l.length / 72), 0),
    ),
  );

/** A long text: the context, the decision, the consequences, the compliance. */
export function TextPart({ host, part, field, label, placeholder }: PartProps & { field: "context" | "decision" | "consequences" | "compliance"; label: string; placeholder: string }) {
  const [text, setText] = useState(host.d[field]);
  return (
    <PartForm host={host} part={part} changed={useChanged(text)} texts={text} typed={text} make={() => ({ [field]: text })}>
      <label className="field">
        <span className="visually-hidden">{label}</span>
        <textarea className="dec-long" rows={rowsFor(text)} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} data-testid={`decision-${part}`} />
      </label>
      {field === "compliance" && <AddRule text={text} onAdd={(rule) => setText(withRule(text, rule))} />}
    </PartForm>
  );
}

/** One line of text, or a day. */
export function LinePart({
  host,
  part,
  field,
  label,
  date = false,
  placeholder,
}: PartProps & { field: "title" | "appliesTo" | "date" | "reviewBy" | "decideBy" | "expires"; label: string; date?: boolean; placeholder?: string }) {
  const [text, setText] = useState(host.d[field]);
  const changed = useChanged(text);
  const at = { value: text, "data-unsaved": changed ? "true" : undefined, "data-testid": `decision-${part}` };
  return (
    <PartForm
      host={host}
      part={part}
      line
      changed={changed}
      texts={text}
      typed={date ? undefined : text}
      make={() => ((field === "title" || field === "date") && !text.trim() ? `A decision needs a ${field}.` : { [field]: text })}
    >
      <label className="field">
        <span className="visually-hidden">{label}</span>
        {field === "title" ? (
          // One line of text, on as many lines as it needs at that size: Enter saves it, and a line break that is pasted is a space.
          <textarea {...at} className="dec-title-field" rows={Math.ceil((text.length + 1) / 38)} onChange={(e) => setText(e.target.value.replace(/\n/g, " "))} />
        ) : (
          <input {...at} type={date ? "date" : "text"} onChange={(e) => setText(e.target.value)} placeholder={placeholder} />
        )}
      </label>
    </PartForm>
  );
}

// ------------------------------------------------------------------ chips

export function TagsPart({ host, part, field, label, placeholder }: PartProps & { field: "deciders" | "tags"; label: string; placeholder: string }) {
  const [value, setValue] = useState(host.d[field]);
  return (
    <PartForm host={host} part={part} line changed={useChanged(value)} texts={value} make={() => ({ [field]: value })}>
      <TagInput label={label} hideLabel value={value} suggestions={[...new Set(host.all.flatMap((x) => x[field]))]} onChange={setValue} placeholder={placeholder} testId={`decision-${part}`} />
    </PartForm>
  );
}

interface Choice {
  id: string;
  label: string;
}

/** Things chosen from a list, as chips. */
function Chips({
  value,
  choices,
  name,
  label,
  offer,
  onChange,
  testId,
}: {
  value: string[];
  choices: Choice[];
  /** One of the chosen, also when it is not in the list any more. */
  name(id: string): string;
  label: string;
  offer: string;
  onChange(value: string[]): void;
  testId: string;
}) {
  const select = useRef<HTMLSelectElement>(null);
  return (
    <div className="chips">
      {value.map((id) => (
        <span className="chip" key={id}>
          {name(id)}
          <button
            type="button"
            className="icon"
            aria-label={`Remove ${name(id)}`}
            title={`Remove ${name(id)}`}
            onClick={() => {
              onChange(value.filter((x) => x !== id));
              // The button goes with its chip, and the focus stays in the part.
              select.current?.focus();
            }}
          >
            ×
          </button>
        </span>
      ))}
      <select ref={select} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])} aria-label={label} className="chip-input" data-testid={testId}>
        <option value="">{offer}</option>
        {choices
          .filter((o) => !value.includes(o.id))
          .map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
      </select>
    </div>
  );
}

export function AboutPart({ host, part }: PartProps) {
  const { state } = host;
  const [value, setValue] = useState(host.d.affects);
  const objects = [...state.elements.map((e) => ({ id: e.id, label: e.name })), ...state.relationships.map((r) => ({ id: r.id, label: objectName(state, r.id) ?? r.id }))];
  return (
    <PartForm host={host} part={part} line changed={useChanged(value)} texts={null} make={() => ({ affects: value })}>
      <Chips
        value={value}
        choices={objects}
        name={(id) => objectName(state, id) ?? `${id} (removed)`}
        label="Add an element or relationship"
        offer="Add an element or relationship…"
        onChange={setValue}
        testId="decision-affects-add"
      />
    </PartForm>
  );
}

function ReplacesChips({ host, value, onChange }: { host: PartHost; value: string[]; onChange(value: string[]): void }) {
  const others = host.all.filter((x) => x.id !== host.d.id && !x.error);
  return (
    <>
      <Chips
        value={value}
        choices={others.map((o) => ({ id: o.id, label: `${o.id} ${o.title}` }))}
        name={(id) => `${id} ${host.all.find((x) => x.id === id)?.title ?? ""}`.trim()}
        label="Replaces decision"
        offer="Add a decision this replaces…"
        onChange={onChange}
        testId="decision-supersedes-add"
      />
      <span className="muted small">When this decision is accepted, the ones it replaces are marked superseded.</span>
    </>
  );
}

export function ReplacesPart({ host, part }: PartProps) {
  const [value, setValue] = useState(host.d.supersedes);
  return (
    <PartForm host={host} part={part} line changed={useChanged(value)} texts={null} make={() => ({ supersedes: value })}>
      <ReplacesChips host={host} value={value} onChange={setValue} />
    </PartForm>
  );
}

// ------------------------------------------------------------------ the kind, with the field it brings

export function KindPart({ host, part }: PartProps) {
  const { d } = host;
  const [kind, setKind] = useState<DecisionKind>(d.kind);
  const [own, setOwn] = useState({ decideBy: d.decideBy, expires: d.expires, appliesTo: d.appliesTo, supersedes: d.supersedes });
  const set = (patch: Partial<typeof own>) => setOwn({ ...own, ...patch });
  /** Only the field of the chosen kind is here and is sent; the others stay as they are. */
  const brings = (): DecisionBody =>
    kind === "deferred"
      ? { decideBy: own.decideBy }
      : kind === "time-boxed"
        ? { expires: own.expires }
        : kind === "policy"
          ? { appliesTo: own.appliesTo }
          : kind === "reversal"
            ? { supersedes: own.supersedes }
            : {};
  return (
    <PartForm host={host} part={part} changed={useChanged([kind, brings()])} texts={brings()} make={() => ({ kind, ...brings() })}>
      <div className="dec-grid">
        <label className="field">
          <span>Kind</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as DecisionKind)} data-testid="decision-kind">
            {DECISION_KINDS.map((k) => (
              <option key={k} value={k}>
                {DECISION_KIND_INFO[k].label}
              </option>
            ))}
          </select>
        </label>
        {kind === "deferred" && (
          <label className="field">
            <span>Decide by</span>
            <input type="date" value={own.decideBy} onChange={(e) => set({ decideBy: e.target.value })} data-testid="decision-decide-by" />
          </label>
        )}
        {kind === "time-boxed" && (
          <label className="field">
            <span>Expires</span>
            <input type="date" value={own.expires} onChange={(e) => set({ expires: e.target.value })} data-testid="decision-expires" />
          </label>
        )}
      </div>
      <p className="muted small dec-hint" role="status">
        {DECISION_KIND_INFO[kind].hint}
      </p>
      {kind === "policy" && (
        <label className="field">
          <span>Applies to</span>
          <input type="text" value={own.appliesTo} onChange={(e) => set({ appliesTo: e.target.value })} placeholder="e.g. every service that stores personal data" data-testid="decision-applies-to" />
        </label>
      )}
      {kind === "reversal" && (
        <div className="field">
          <span>Replaces</span>
          <ReplacesChips host={host} value={own.supersedes} onChange={(supersedes) => set({ supersedes })} />
        </div>
      )}
    </PartForm>
  );
}

// ------------------------------------------------------------------ alternatives

interface AlternativeRow extends Omit<DecisionAlternative, "wouldChooseIf"> {
  /** Its name when the part was opened; null for one that was added. */
  was: string | null;
  /** One condition in each line. */
  conditions: string;
}
const NO_ALTERNATIVE: AlternativeRow = { was: null, name: "", whyNot: "", conditions: "", notes: "" };

/**
 * The mark of a stored row, the one it has in the document: what leads to a text finds it while the form is open too. None once a row was typed in,
 * moved or taken out: its place says nothing of the stored one then, and the whole form is shown.
 */
const rowMark = (part: "alternatives" | "links" | "triggers", i: number, stored: readonly unknown[], changed: boolean) => (changed || i >= stored.length ? undefined : `${part}:${i}`);

export function AlternativesPart({ host, part }: PartProps) {
  const { d } = host;
  const [rows, setRows] = useState<AlternativeRow[]>(() =>
    d.alternatives.length ? d.alternatives.map(({ wouldChooseIf, ...a }) => ({ ...a, was: a.name, conditions: wouldChooseIf.join("\n") })) : [NO_ALTERNATIVE],
  );
  const [watch, setWatch] = useState(false);
  const typed = useChanged(rows);
  const set = (i: number, patch: Partial<AlternativeRow>) => setRows(rows.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const alternatives = rows.filter((a) => a.name.trim()).map(({ was: _was, conditions, ...a }) => ({ ...a, wouldChooseIf: conditionLines(conditions) }));
  const names = new Map(rows.flatMap((a) => (a.was !== null && a.name.trim() && a.name.trim() !== a.was ? [[a.was, a.name.trim()] as const] : [])));
  const triggers = renamedIn(d.triggers, names);
  const toWatch = conditionTriggers(alternatives, triggers);
  const last = useRef<HTMLDivElement>(null);
  return (
    <PartForm
      host={host}
      part={part}
      changed={useChanged([rows, watch])}
      texts={rows}
      make={() => {
        if (rows.some((a) => !a.name.trim() && (a.whyNot.trim() || a.conditions.trim() || a.notes.trim()))) return "Give each alternative a name, or remove it.";
        const next = watch ? [...triggers, ...toWatch] : triggers;
        return { alternatives, ...(JSON.stringify(next) === JSON.stringify(d.triggers) ? {} : { triggers: next }) };
      }}
    >
      <div className="dec-alts edit" ref={last}>
        {rows.map((a, i) => (
          <div
            key={i}
            className="dec-alt"
            role="group"
            aria-label={`Alternative ${i + 1}${a.name ? `: ${a.name}` : ""}`}
            data-part={rowMark("alternatives", i, d.alternatives, typed)}
            data-testid={`decision-alt-${i}`}
          >
            <div className="row">
              <input
                type="text"
                value={a.name}
                onChange={(e) => set(i, { name: e.target.value })}
                placeholder="Option, e.g. Streaming pipeline"
                aria-label="Alternative"
                data-testid={`decision-alt-${i}-name`}
              />
              <button
                type="button"
                className="ghost icon"
                aria-label={`Remove this alternative${a.name ? `: ${a.name}` : ""}`}
                title="Remove this alternative"
                onClick={() => {
                  setRows(rows.filter((_, j) => j !== i));
                  last.current?.querySelector<HTMLElement>('[data-testid="decision-alt-add"]')?.focus();
                }}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
            <label className="field">
              <span>Why not now</span>
              <textarea rows={2} value={a.whyNot} onChange={(e) => set(i, { whyNot: e.target.value })} data-testid={`decision-alt-${i}-why`} />
            </label>
            <label className="field">
              <span>We would choose it if… (one condition per line)</span>
              <textarea rows={2} value={a.conditions} onChange={(e) => set(i, { conditions: e.target.value })} placeholder="we had a platform team on call" data-testid={`decision-alt-${i}-if`} />
            </label>
            {(a.notes || (a.was !== null && d.alternatives.some((x) => x.name === a.was && x.notes))) && (
              <label className="field">
                <span>Notes</span>
                <textarea rows={2} value={a.notes} onChange={(e) => set(i, { notes: e.target.value })} />
              </label>
            )}
          </div>
        ))}
        <button
          type="button"
          className="add"
          onClick={() => {
            setRows([...rows, NO_ALTERNATIVE]);
            window.setTimeout(() => last.current?.querySelector<HTMLElement>(`[data-testid="decision-alt-${rows.length}-name"]`)?.focus());
          }}
          data-testid="decision-alt-add"
        >
          + Add an alternative
        </button>
      </div>
      {(toWatch.length > 0 || watch) && (
        <label className="dec-tick">
          <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} data-testid="decision-watch-conditions" />
          <span>Watch these conditions under “Revisit when” too</span>
        </label>
      )}
    </PartForm>
  );
}

// ------------------------------------------------------------------ expected impact

export function ImpactsPart({ host, part }: PartProps) {
  const { d } = host;
  const characteristics = host.state.characteristics.map((c) => c.name);
  const [impacts, setImpacts] = useState(() => (d.impacts.length || d.impactsRaw !== undefined ? impactRows(d.impacts, characteristics) : [newImpactRow([])]));
  // A stored `impacts:` that is no list, which the person chose to replace.
  const [replaced, setReplaced] = useState(false);
  const [tried, setTried] = useState(0);
  // Sent only when it was changed: any `impacts` in a request replaces a hand-written line that is no list.
  const other = replaced || (d.impactsRaw === undefined && JSON.stringify(impactItems(impacts)) !== JSON.stringify(d.impacts));
  return (
    <PartForm
      host={host}
      part={part}
      changed={useChanged([impacts, replaced])}
      texts={null}
      make={() => {
        // A row with nothing in it is nothing, but not in place of a line that is replaced: that would delete the line without a word.
        if (!other || !impacts.some((r) => (replaced || !untouched(r)) && impactProblem(r, impacts))) return other ? { impacts: impactItems(impacts) } : {};
        setTried((n) => n + 1);
        return null;
      }}
    >
      <ImpactFields
        rows={impacts}
        names={characteristics}
        unread={d.impactsRaw}
        replaced={replaced}
        tried={tried}
        onRows={setImpacts}
        onReplace={(on) => {
          setReplaced(on);
          if (!on) setImpacts([]);
        }}
      />
    </PartForm>
  );
}

// ------------------------------------------------------------------ assumptions

export function AssumptionsPart({ host, part }: PartProps) {
  const { items } = host;
  const [value, setValue] = useState(host.d.assumptions);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** What is cited now, with an item that was added since the last render. */
  const cited = useRef(value);
  cited.current = value;
  const typedNow = useRef(typed);
  typedNow.current = typed;
  const adding = useRef<{ text: string; done: Promise<boolean> } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /** The typed assumption becomes an item of the checklist: false when it could not (the reason stands under the field). */
  const add = async (): Promise<boolean> => {
    const text = typed.trim();
    // One after another: the one on its way may hold a text from before.
    while (adding.current) {
      const { text: before, done } = adding.current;
      if (!(await done)) return false;
      if (before === text) return true;
    }
    const run = async () => {
      try {
        const { id } = await api.checklistAdd({ text, kind: "assumption" });
        cited.current = [...cited.current, id];
        setValue((x) => [...x, id]);
        setTyped((now) => (now.trim() === text ? "" : now)); // the next one may be typed already
        setError(null);
        host.onChecklistChanged();
        return true;
      } catch (e) {
        setError(typedNow.current.trim() === text ? errorMessage(e) : `“${text}” was not added: ${errorMessage(e)}`);
        return false;
      }
    };
    const done = run().finally(() => (adding.current = null));
    adding.current = { text, done };
    return done;
  };
  return (
    <PartForm
      host={host}
      part={part}
      changed={useChanged([value, typed.trim()])}
      texts={typed}
      make={async () => {
        // An assumption that is typed and not added yet belongs to the decision that is saved.
        const added = typed.trim() ? await add() : adding.current ? await adding.current.done : true;
        return added ? { assumptions: cited.current } : null;
      }}
    >
      <Chips
        value={value}
        choices={items.filter((x) => x.kind === "assumption").map((x) => ({ id: x.id, label: x.text }))}
        name={(id) => items.find((x) => x.id === id)?.text ?? "Not in the checklist"}
        label="Cite an assumption from the checklist"
        offer="Cite an assumption from the checklist…"
        onChange={setValue}
        testId="decision-assumption-add"
      />
      {host.state.can?.checklist && (
        <div className="row">
          <input
            ref={field}
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (typed.trim()) void add();
              }
            }}
            placeholder="Add as assumption… (a new checklist item)"
            aria-label="Add as assumption"
            data-testid="decision-assumption-new"
          />
          <button
            type="button"
            className="add"
            disabled={!typed.trim()}
            onClick={() => {
              // The button is off once the field is empty again.
              field.current?.focus();
              void add();
            }}
            data-testid="decision-assumption-new-add"
          >
            + Add
          </button>
        </div>
      )}
      {error && (
        <span className="danger-text small" role="alert">
          {error}
        </span>
      )}
    </PartForm>
  );
}

// ------------------------------------------------------------------ links

const NO_LINK: DecisionLink = { title: "", kind: "web", target: "", note: "" };

export function LinksPart({ host, part }: PartProps) {
  const [rows, setRows] = useState<DecisionLink[]>(() => (host.d.links.length ? structuredClone(host.d.links) : [NO_LINK]));
  const changed = useChanged(rows);
  const set = (i: number, patch: Partial<DecisionLink>) => setRows(rows.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const box = useRef<HTMLDivElement>(null);
  const focus = (testId: string) => window.setTimeout(() => box.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus());
  const swap = (i: number, by: number) => {
    const next = [...rows];
    const to = i + by;
    [next[i], next[to]] = [next[to]!, next[i]!];
    setRows(next);
    // The focus goes with the link that moved: to the other button at an end of the list, where the pressed one is off.
    const up = to === 0 ? false : to === rows.length - 1 ? true : by < 0;
    focus(`decision-link-${to}-${up ? "up" : "down"}`);
  };
  return (
    <PartForm host={host} part={part} changed={changed} texts={rows} make={() => ({ links: rows.filter((l) => l.title.trim() || l.target.trim()).map(cleanLink) })}>
      <div className="dec-link-rows" ref={box}>
        {rows.map((l, i) => (
          <div
            key={i}
            className="dec-link-row"
            role="group"
            aria-label={`Link ${i + 1}${l.title ? `: ${l.title}` : ""}`}
            data-part={rowMark("links", i, host.d.links, changed)}
            data-testid={`decision-link-row-${i}`}
          >
            <div className="row">
              <select value={l.kind} onChange={(e) => set(i, { kind: e.target.value as DecisionLinkKind })} aria-label="Kind of link" data-testid={`decision-link-${i}-kind`}>
                {DECISION_LINK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {LINK_LABEL[k]}
                  </option>
                ))}
              </select>
              <input type="text" value={l.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="Title" aria-label="Link title" data-testid={`decision-link-${i}-title`} />
              <button type="button" className="ghost icon" aria-label="Move this link up" disabled={i === 0} onClick={() => swap(i, -1)} data-testid={`decision-link-${i}-up`}>
                ↑
              </button>
              <button type="button" className="ghost icon" aria-label="Move this link down" disabled={i === rows.length - 1} onClick={() => swap(i, 1)} data-testid={`decision-link-${i}-down`}>
                ↓
              </button>
              <button
                type="button"
                className="ghost icon"
                aria-label="Remove this link"
                onClick={() => {
                  setRows(rows.filter((_, j) => j !== i));
                  focus("decision-link-add");
                }}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
            <div className="row">
              <input
                type="text"
                value={l.target}
                onChange={(e) => set(i, { target: e.target.value })}
                placeholder={LINK_PLACEHOLDER[l.kind]}
                aria-label="Link target"
                data-part-focus
                data-testid={`decision-link-${i}-target`}
              />
              {l.kind === "code" && (
                <>
                  <input
                    type="number"
                    min={1}
                    className="dec-line-no"
                    value={l.lines?.from ?? ""}
                    onChange={(e) => {
                      const from = Number(e.target.value);
                      set(i, { lines: from > 0 ? { from, to: Math.max(from, l.lines?.to ?? from) } : undefined });
                    }}
                    placeholder="From line"
                    aria-label="From line"
                    data-testid={`decision-link-${i}-from`}
                  />
                  <input
                    type="number"
                    min={1}
                    className="dec-line-no"
                    value={l.lines?.to ?? ""}
                    disabled={!l.lines}
                    onChange={(e) => l.lines && set(i, { lines: { from: l.lines.from, to: Math.max(l.lines.from, Number(e.target.value) || l.lines.from) } })}
                    placeholder="To line"
                    aria-label="To line"
                    data-testid={`decision-link-${i}-to`}
                  />
                </>
              )}
            </div>
            {l.kind === "local" && <span className="muted small">dp stores only the path. Teammates see it but may not have the file.</span>}
            <input type="text" value={l.note} onChange={(e) => set(i, { note: e.target.value })} placeholder="Note (optional)" aria-label="Link note" data-testid={`decision-link-${i}-note`} />
          </div>
        ))}
        <button
          type="button"
          className="add"
          onClick={() => {
            setRows([...rows, NO_LINK]);
            focus(`decision-link-${rows.length}-title`);
          }}
          data-testid="decision-link-add"
        >
          + Add a link
        </button>
      </div>
    </PartForm>
  );
}

// ------------------------------------------------------------------ attachments

export function AttachmentsPart({ host, part }: PartProps) {
  const stored = host.d.attachments ?? [];
  const [before] = useState(stored);
  const [files, setFiles] = useState(stored);
  /** What was attached and taken off here, against the files as the part was opened. */
  const change = (): AttachmentChange => {
    const [had, have] = [new Set(before.map(attachmentKey)), new Set(files.map(attachmentKey))];
    const add = files.filter((a) => !had.has(attachmentKey(a))).map((a) => ("hash" in a ? { hash: a.hash, name: a.name } : { local: a.local, name: a.name }));
    const remove = [...had].filter((k) => !have.has(k));
    return { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) };
  };
  const changed = Object.keys(change()).length > 0;
  return (
    <PartForm host={host} part={part} changed={changed} texts={change()} make={() => ({ attachments: change() })}>
      <div className="field" data-testid="decision-attachments">
        <div className="row">
          {host.state.can.attach && (
            <AttachButton
              onUploaded={(done: Uploaded[]) =>
                // Added to the list as it is when the upload ends: a file removed while it uploaded stays removed.
                setFiles((now) => [...now, ...done.filter((u) => !now.some((a) => attachmentKey(a) === u.hash)).map(uploadedAsRef)])
              }
            />
          )}
          <ReferenceLocalButton onAdd={(l) => setFiles((now) => (now.some((a) => attachmentKey(a) === l.local) ? now : [...now, uploadedAsRef({ hash: "", type: "text", size: 0, ...l })]))} />
        </div>
        <AttachmentStrip noOpen items={files} onRemove={(a) => setFiles((now) => now.filter((x) => attachmentKey(x) !== attachmentKey(a)))} />
      </div>
    </PartForm>
  );
}

// ------------------------------------------------------------------ revisit when

const NO_TRIGGER: DecisionTrigger = { text: "", met: false, alternative: "" };

export function TriggersPart({ host, part }: PartProps) {
  const { alternatives, triggers } = host.d;
  const [rows, setRows] = useState<DecisionTrigger[]>(() => (triggers.length ? triggers : [NO_TRIGGER]));
  const changed = useChanged(rows);
  const set = (i: number, patch: Partial<DecisionTrigger>) => setRows(rows.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const box = useRef<HTMLDivElement>(null);
  const focus = (testId: string) => window.setTimeout(() => box.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus());
  const toWatch = conditionTriggers(alternatives, rows);
  return (
    <PartForm host={host} part={part} changed={changed} texts={rows} make={() => ({ triggers: rows.filter((t) => t.text.trim()) })}>
      <div ref={box}>
        <ul className="dec-triggers edit" role="list">
          {rows.map((t, i) => (
            <li key={i} data-part={rowMark("triggers", i, triggers, changed)}>
              <input type="checkbox" checked={t.met} onChange={(e) => set(i, { met: e.target.checked })} aria-label={`Happened${t.text ? `: ${t.text}` : ""}`} title="It happened" />
              <input
                type="text"
                value={t.text}
                onChange={(e) => set(i, { text: e.target.value })}
                placeholder="Something that would change the answer"
                aria-label="Trigger"
                data-part-focus
                data-testid={`decision-trigger-${i}-text`}
              />
              <button
                type="button"
                className="ghost icon"
                aria-label={`Remove this trigger${t.text ? `: ${t.text}` : ""}`}
                onClick={() => {
                  setRows(rows.filter((_, j) => j !== i));
                  focus("decision-trigger-add");
                }}
              >
                ×
              </button>
              {(alternatives.length > 0 || t.alternative) && (
                <select
                  value={t.alternative}
                  onChange={(e) => set(i, { alternative: e.target.value })}
                  aria-label={`Would favour${t.text ? `, if ${t.text}` : ""}`}
                  data-testid={`decision-trigger-${i}-alternative`}
                >
                  <option value="">No alternative in particular</option>
                  {[...new Set([...alternatives.map((a) => a.name), t.alternative])].filter(Boolean).map((name) => (
                    <option key={name} value={name}>
                      → {name}
                    </option>
                  ))}
                </select>
              )}
            </li>
          ))}
        </ul>
        <div className="row">
          <button
            type="button"
            className="add"
            onClick={() => {
              setRows([...rows, NO_TRIGGER]);
              focus(`decision-trigger-${rows.length}-text`);
            }}
            data-testid="decision-trigger-add"
          >
            + Add a trigger
          </button>
          {toWatch.length > 0 && (
            <button
              type="button"
              className="add"
              onClick={() => {
                // The button goes with what it did.
                focus("decision-trigger-add");
                setRows([...rows.filter((t) => t.text.trim()), ...toWatch]);
              }}
              title="Each condition under the alternatives becomes a trigger to watch"
              data-testid="decision-copy-conditions"
            >
              + Watch the alternatives' conditions
            </button>
          )}
        </div>
      </div>
    </PartForm>
  );
}

/** Puts a rule at the end of the Compliance text, and says which rules dp reads there, so that a typed ID is confirmed. */
function AddRule({ text, onAdd }: { text: string; onAdd(rule: RuleId): void }) {
  const named = namedRules(text);
  // A closed list changes its value with each arrow key on some systems. A rule chosen with keys waits for Enter or the button.
  const [held, setHeld] = useState<RuleId | null>(null);
  const byKey = useRef(false);
  const add = (rule: RuleId) => {
    setHeld(null);
    onAdd(rule);
  };
  return (
    <div className="dec-add-rule">
      <select
        value={held ?? ""}
        onPointerDown={() => (byKey.current = false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && held) {
            e.preventDefault();
            add(held);
          } else if (e.key !== "Tab" && e.key !== "Escape") byKey.current = true;
        }}
        onChange={(e) => {
          const rule = e.target.value;
          if (!isRuleId(rule)) setHeld(null);
          else if (byKey.current) setHeld(rule);
          else add(rule);
        }}
        aria-label="Add a rule to Compliance"
        data-testid="decision-add-rule"
      >
        <option value="">Add a rule…</option>
        {(Object.keys(RULE_CATEGORY_LABEL) as (keyof typeof RULE_CATEGORY_LABEL)[]).map((c) => {
          const rules = COMPLIANCE_RULES.filter((id) => ruleDef(id).category === c);
          return (
            rules.length > 0 && (
              <optgroup key={c} label={RULE_CATEGORY_LABEL[c]}>
                {rules.map((id) => (
                  <option key={id} value={id} disabled={named.includes(id)}>
                    {ruleDef(id).title}
                  </option>
                ))}
              </optgroup>
            )
          );
        })}
      </select>
      {held && (
        <button
          type="button"
          className="small"
          onClick={(e) => {
            // The button goes with what it did.
            e.currentTarget.parentElement?.querySelector("select")?.focus();
            add(held);
          }}
          aria-label={`Add this rule: ${ruleDef(held).title}`}
          data-testid="decision-add-rule-held"
        >
          Add this rule
        </button>
      )}
      <span className="muted small" role="status" data-testid="decision-rules-named">
        {named.length ? `dp checks: ${named.map(ruleTitle).join(", ")}` : text.trim() ? "dp finds no rule in this text." : ""}
      </span>
    </div>
  );
}
