/**
 * The fields of the guided import (COD-17), one component per kind of field and none per kind of question: a new question needs
 * no change here. Each is controlled: it shows `value` (`fieldValue`) and hands back the whole new value. What is typed or picked
 * and not added yet ("add your own", "One of its files") is the parent's too (`pending`): it is asked about and saved like the rest.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { api } from "../api";
import { useCodeOff } from "../common/codeOff";
import { CopyButton } from "../common/CopyButton";
import { ReferenceLocalButton, useLocalFiles } from "../common/LocalFiles";
import { errorMessage } from "../common/notify";
import { plural } from "../common/plural";
import { CodePicker } from "../panels/CodePickers";
import { keyCodeLabel, linePin, sameEntry } from "../panels/keyCodeText";
import type { CodeSearchResult, FilledField, InterviewFileRef, InterviewFilesAnswer, InterviewOption, InterviewTicks, InterviewValue, KeyCodeEntry } from "../types";
import { PROPOSED } from "./interviewBmoText";
import { blankRow, FILES_MAX, homePathText, problemUnder, sameText, TYPED, valueLines, type RowValue } from "./interviewText";
import { EmptyNote } from "../common/Empty";

/** The second click of a double click does nothing: the first one can have moved this button under the pointer. */
export const firstClick = (run: () => void) => (e: MouseEvent) => {
  if (e.detail < 2) run();
};

type Of<K extends FilledField["kind"]> = Extract<FilledField, { kind: K }>;
export type OpenFile = (path: string, lines?: { from: number; to: number }) => void;

export interface FieldProps {
  field: FilledField;
  value: InterviewValue;
  /** The new value; undefined: it stays, and only `pending` changes. */
  onChange(value: InterviewValue | undefined, pending?: string): void;
  /** What stands in the field's own "add" box. */
  pending: string;
  /** The card, for its own files and search (`keyCode`). */
  card: string;
  /** What the row is about, on a page of rows: the field's label alone would be the same on each row. */
  of?: string;
  /** The server's problems of the card, by place (`fieldProblems`). */
  problems: Readonly<Record<string, string>>;
  /** Options that came with a later scan than the stored answer. */
  fresh?: ReadonlySet<string>;
  /** Whose text the field starts with (`proposedBy`); absent: dp's. */
  from?: keyof typeof PROPOSED;
  onOpenFile: OpenFile;
}
type Props<K extends FilledField["kind"]> = Omit<FieldProps, "field"> & { field: Of<K> };

/** From this many options on, a list can be filtered. */
const FILTER_FROM = 12;
const NO_OPTIONS: ReadonlySet<string> = new Set();

/** Enter here belongs to the small form it is in, never to the card around it. */
const ownEnter = (e: KeyboardEvent) => e.key === "Enter" && e.stopPropagation();
/** A press on "Add" leaves the focus in the box beside it: the box empties, so the button is off before the click is over. */
const keepBox = (e: MouseEvent) => e.preventDefault();

export function FieldView(p: FieldProps) {
  const f = p.field;
  switch (f.kind) {
    case "text":
      return <TextInput {...p} field={f} />;
    case "pick":
      return <PickInput {...p} field={f} />;
    case "ticks":
      return <TicksInput {...p} field={f} />;
    case "each":
      return <EachInput {...p} field={f} />;
    case "rows":
      return <RowsInput {...p} field={f} />;
    case "keyCode":
      return <KeyCodeInput {...p} field={f} />;
  }
}

/** A value as text, where nothing can be changed. */
export function FieldText({ field, value, byBmo = false }: { field: FilledField; value: InterviewValue; /** It is BMO's text, that a person approved. */ byBmo?: boolean }) {
  const lines = valueLines(field, value);
  return (
    <div className="iv-field" data-testid={`iv-value-${field.key}`}>
      <span className="muted small">
        {field.label}
        {byBmo && " (from BMO)"}
      </span>
      {lines.length === 0 ? (
        <span className="muted">Nothing</span>
      ) : lines.length === 1 ? (
        <span className="iv-text">{lines[0]}</span>
      ) : (
        <ul className="iv-lines">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const nameOf = (label: string, of: string | undefined): string => (of ? `${label}, ${of}` : label);

function Problem({ id, text }: { id: string; text: string | undefined }) {
  return text ? (
    <span className="field-error small" id={id} data-testid="iv-field-problem">
      {text}
    </span>
  ) : null;
}

/** The label line of a field: what is not needed says so, and what is needed does too for a screen reader (`aria-required`). A choice per item always has one. */
function LabelText({ field }: { field: FilledField }) {
  return (
    <span>
      {field.label}
      {!field.required && field.kind !== "each" && <span className="muted small"> (optional)</span>}
    </span>
  );
}

const Hint = ({ id, text }: { id: string; text: string | undefined }) =>
  text ? (
    <span className="muted small iv-field-hint" id={id}>
      {text}
    </span>
  ) : null;

const describedBy = (...ids: (string | false | undefined)[]): string | undefined => ids.filter(Boolean).join(" ") || undefined;

// ---------------------------------------------------------------- text

function TextInput({ field: f, value, onChange, of, problems, from = "dp", onOpenFile }: Props<"text">) {
  const id = useId();
  const v = value as string;
  const problem = problems[f.key];
  const shared = {
    id,
    value: v,
    maxLength: f.max,
    "aria-label": of && nameOf(f.label, of),
    "aria-required": f.required,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": describedBy(f.hint && `${id}-h`, problem && `${id}-p`),
    "data-testid": `iv-field-${f.key}`,
  };
  const offers = (f.offers ?? []).filter((o) => !sameText(o.text, v));
  const proposed = f.value && !sameText(f.value, v) && !offers.some((o) => sameText(o.text, f.value!)) ? f.value : null;
  return (
    <div className="iv-field">
      <label className="field" htmlFor={id}>
        <LabelText field={f} />
        {(f.lines ?? 1) > 1 ? <textarea {...shared} rows={f.lines} onChange={(e) => onChange(e.target.value)} /> : <input {...shared} type="text" onChange={(e) => onChange(e.target.value)} />}
      </label>
      <Hint id={`${id}-h`} text={f.hint} />
      <Problem id={`${id}-p`} text={problem} />
      {proposed !== null && (
        <p className="iv-offer small">
          <span className="muted" id={`${id}-o`}>
            {PROPOSED[from].line} “{proposed}”
          </span>
          <button
            type="button"
            className="tiny"
            onClick={firstClick(() => onChange(proposed))}
            aria-label={`${PROPOSED[from].name} ${nameOf(f.label, of)}`}
            aria-describedby={`${id}-o`}
            data-testid={`iv-proposed-${f.key}`}
          >
            {PROPOSED[from].button}
          </button>
        </p>
      )}
      {offers.map((o, i) => (
        <p key={i} className="iv-offer small" data-testid={`iv-offer-${f.key}`}>
          <span>
            “{o.text}”{o.path && <> · {<PathLink path={o.path} line={o.line} onOpenFile={onOpenFile} />}</>}
          </span>
          <button type="button" className="tiny" onClick={firstClick(() => onChange(o.text))} aria-label={`Use this: “${o.text}” for ${nameOf(f.label, of)}`}>
            Use this
          </button>
        </p>
      ))}
    </div>
  );
}

/** A file dp names, opened for reading. */
export function PathLink({ path, line, onOpenFile }: { path: string; line?: number; onOpenFile: OpenFile }) {
  return (
    <button type="button" className="link iv-path" onClick={() => onOpenFile(path, line ? { from: line, to: line } : undefined)} title={`Open ${path}`}>
      {line ? `${path}:${line}` : path}
    </button>
  );
}

// ---------------------------------------------------------------- pick

/** The options of a select, under their headings, in the order they come. */
function Options({ options }: { options: readonly InterviewOption[] }) {
  return groupsOf(options).map((g) =>
    g.title === null ? (
      g.options.map((o) => <Option key={o.id} o={o} />)
    ) : (
      <optgroup key={g.title} label={g.title}>
        {g.options.map((o) => (
          <Option key={o.id} o={o} />
        ))}
      </optgroup>
    ),
  );
}
const Option = ({ o }: { o: InterviewOption }) => <option value={o.id}>{o.label}</option>;

/** Options by heading: the ones without one first, each other heading where it first stands. */
function groupsOf(options: readonly InterviewOption[]): { title: string | null; options: InterviewOption[] }[] {
  const by = new Map<string | null, InterviewOption[]>([[null, []]]);
  for (const o of options) {
    const k = o.group ?? null;
    const list = by.get(k);
    if (list) list.push(o);
    else by.set(k, [o]);
  }
  return [...by].filter(([, l]) => l.length > 0).map(([title, l]) => ({ title, options: l }));
}

/** A select, with a text box once "type a new one" is picked. The value is an option's ID, `new:<text>` or "". */
function PickBox({
  options,
  typed,
  max,
  value,
  onChange,
  label,
  id,
  problem,
  hint,
  required,
  testId,
}: {
  options: readonly InterviewOption[];
  typed?: string;
  max?: number;
  value: string;
  onChange(v: string): void;
  /** The accessible name, where no `<label>` points at `id`. */
  label?: string;
  id: string;
  problem?: boolean;
  hint?: boolean;
  required?: boolean;
  testId: string;
}) {
  const isTyped = value.startsWith(TYPED);
  const detail = options.find((o) => o.id === value)?.detail;
  return (
    <>
      <select
        id={id}
        value={isTyped ? TYPED : value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        aria-required={required}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-h`, detail !== undefined && `${id}-d`, problem && `${id}-p`)}
        data-testid={testId}
      >
        {/* The parts can wait for the answer to an earlier question. */}
        <option value="">{!required ? "Not said" : options.length || typed ? "Choose…" : "Nothing to choose from yet"}</option>
        <Options options={options} />
        {typed && <option value={TYPED}>{typed}…</option>}
      </select>
      {isTyped && (
        <input
          type="text"
          value={value.slice(TYPED.length)}
          maxLength={max}
          placeholder={typed}
          onChange={(e) => onChange(TYPED + e.target.value)}
          aria-label={typed}
          aria-describedby={describedBy(problem && `${id}-p`)}
          data-testid={`${testId}-typed`}
        />
      )}
      {detail && (
        <span className="muted small" id={`${id}-d`}>
          {detail}
        </span>
      )}
    </>
  );
}

function PickInput({ field: f, value, onChange, of, problems }: Props<"pick">) {
  const id = useId();
  return (
    <div className="iv-field">
      <div className="field">
        <label htmlFor={id}>
          <LabelText field={f} />
        </label>
        <PickBox
          id={id}
          options={f.options}
          typed={f.typed}
          max={f.max}
          value={value as string}
          onChange={onChange}
          label={of && nameOf(f.label, of)}
          required={f.required}
          problem={!!problems[f.key]}
          hint={!!f.hint}
          testId={`iv-field-${f.key}`}
        />
      </div>
      <Hint id={`${id}-h`} text={f.hint} />
      <Problem id={`${id}-p`} text={problems[f.key]} />
    </div>
  );
}

// ---------------------------------------------------------------- ticks

const matches = (o: InterviewOption, q: string): boolean => !q || o.label.toLowerCase().includes(q) || !!o.detail?.toLowerCase().includes(q);

function FilterBox({ q, setQ, shown, total, of }: { q: string; setQ(v: string): void; shown: number; total: number; of?: string }) {
  return (
    <div className="row iv-filter">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={ownEnter} placeholder="Filter" aria-label={nameOf("Filter the list", of)} data-testid="iv-filter" />
      <span className="muted small" role="status">
        {q.trim() ? `${shown} of ${total}` : ""}
      </span>
    </div>
  );
}

/** Options under a heading, folded. Open at first when something in it is ticked or new; then it is the person's to fold. */
function TickGroup({ title, count, open, children }: { title: string; count: number; open: boolean; children: ReactNode }) {
  const [atFirst] = useState(open);
  return (
    <details className="import-details" open={atFirst}>
      <summary>
        {title} ({count})
      </summary>
      <div className="iv-tick-list">{children}</div>
    </details>
  );
}

function TicksInput({ field: f, value, onChange, pending, of, problems, fresh = NO_OPTIONS }: Props<"ticks">) {
  const id = useId();
  const v = value as InterviewTicks;
  const [q, setQ] = useState("");
  const on = useMemo(() => new Set(v.yes), [v.yes]);
  const words = q.trim().toLowerCase();
  const shown = f.options.filter((o) => matches(o, words));
  const typed = v.yes.filter((x) => x.startsWith(TYPED));
  const problem = problemUnder(problems, f.key);
  const ticked = (yes: string[]): InterviewTicks => ({ yes, no: v.no.filter((x) => !yes.includes(x)) });
  const set = (yes: string[]) => onChange(ticked(yes));
  const toggle = (x: string) => set(on.has(x) ? v.yes.filter((y) => y !== x) : [...v.yes, x]);
  // Not when the box loses the focus: a new line above the button that is being pressed moves it away, and the press is lost.
  const add = () => {
    const t = TYPED + pending.trim();
    if (t !== TYPED) onChange(on.has(t) ? undefined : ticked([...v.yes, t]), "");
  };
  const box = (o: InterviewOption) => (
    <label key={o.id} className="check iv-tick">
      <input type="checkbox" checked={on.has(o.id)} onChange={() => toggle(o.id)} data-option={o.id} data-testid={`iv-tick-${o.id}`} />
      <span>
        {o.label}
        {fresh.has(o.id) && <span className="pill-badge">new</span>}
        {o.detail && <span className="muted small"> · {o.detail}</span>}
      </span>
    </label>
  );
  return (
    <fieldset className="iv-field iv-ticks" aria-label={of && nameOf(f.label, of)} aria-describedby={describedBy(f.hint && `${id}-h`, problem && `${id}-p`)} data-testid={`iv-field-${f.key}`}>
      <legend>
        <LabelText field={f} />
      </legend>
      <Hint id={`${id}-h`} text={f.hint} />
      {f.options.length >= FILTER_FROM && <FilterBox q={q} setQ={setQ} shown={shown.length} total={f.options.length} of={of} />}
      {f.options.length > 5 && (
        <div className="row small">
          <button type="button" className="tiny" onClick={() => set([...new Set([...v.yes, ...shown.map((o) => o.id)])])} aria-label={of && `Tick all${words ? " shown" : ""}: ${nameOf(f.label, of)}`}>
            Tick all{words ? " shown" : ""}
          </button>
          <button
            type="button"
            className="tiny"
            onClick={() => {
              const off = new Set(shown.map((o) => o.id));
              set(v.yes.filter((x) => !off.has(x)));
            }}
            aria-label={of && `Tick none${words ? " shown" : ""}: ${nameOf(f.label, of)}`}
          >
            Tick none{words ? " shown" : ""}
          </button>
          <span className="muted" role="status">
            {v.yes.length} ticked
          </span>
        </div>
      )}
      {f.options.length === 0 && !f.typed && <EmptyNote>There is nothing to choose from.</EmptyNote>}
      <div className="iv-tick-list">
        {groupsOf(shown).map((g) =>
          g.title === null ? (
            g.options.map(box)
          ) : (
            <TickGroup key={`${g.title} ${words !== ""}`} title={g.title} count={g.options.length} open={words !== "" || g.options.some((o) => on.has(o.id) || fresh.has(o.id))}>
              {g.options.map(box)}
            </TickGroup>
          ),
        )}
        {typed.map((x) => (
          <label key={x} className="check iv-tick">
            <input type="checkbox" checked onChange={() => toggle(x)} />
            <span>{x.slice(TYPED.length)}</span>
          </label>
        ))}
      </div>
      {f.typed && (
        <div className="row iv-add">
          <input
            type="text"
            value={pending}
            maxLength={f.max}
            placeholder={f.typed}
            aria-label={nameOf(f.typed, of)}
            onChange={(e) => onChange(undefined, e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.ctrlKey || e.metaKey || !pending.trim() || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.stopPropagation();
              add();
            }}
            data-testid={`iv-add-${f.key}`}
          />
          <button type="button" onMouseDown={keepBox} onClick={add} aria-disabled={!pending.trim() || undefined}>
            Add
          </button>
        </div>
      )}
      <Problem id={`${id}-p`} text={problem} />
    </fieldset>
  );
}

// ---------------------------------------------------------------- one choice per item

function EachInput({ field: f, value, onChange, problems }: Props<"each">) {
  const id = useId();
  const v = value as RowValue;
  const [q, setQ] = useState("");
  /** Picked for all of them, and applied by its button: an arrow key on the list alone changes no row. */
  const [forAll, setForAll] = useState("");
  const words = q.trim().toLowerCase();
  const shown = f.items.filter((o) => matches(o, words));
  const problem = problems[f.key];
  return (
    <fieldset className="iv-field" aria-describedby={describedBy(f.hint && `${id}-h`, problem && `${id}-p`)} data-testid={`iv-field-${f.key}`}>
      <legend>
        <LabelText field={f} />
      </legend>
      <Hint id={`${id}-h`} text={f.hint} />
      {f.items.length >= FILTER_FROM && <FilterBox q={q} setQ={setQ} shown={shown.length} total={f.items.length} />}
      {shown.length > 3 && (
        <div className="row small iv-each-all">
          <label className="field inline">
            <span>{words ? "All shown" : "All of them"}</span>
            <select value={forAll} onChange={(e) => setForAll(e.target.value)} data-testid="iv-each-all">
              <option value="">Choose…</option>
              <Options options={f.options} />
            </select>
          </label>
          <button
            type="button"
            className="tiny"
            onClick={() => forAll && onChange({ ...v, ...Object.fromEntries(shown.map((i) => [i.id, forAll])) })}
            aria-disabled={!forAll || undefined}
            data-testid="iv-each-set"
          >
            {words ? "Set all shown" : "Set all"}
          </button>
        </div>
      )}
      <ul className="iv-each">
        {shown.map((i) => (
          <li key={i.id} data-testid={`iv-each-${i.id}`}>
            <label htmlFor={`${id}-${i.id}`}>
              <span className="iv-text">{i.label}</span>
              {i.detail && <span className="muted small"> · {i.detail}</span>}
            </label>
            <span className="iv-each-pick">
              <select
                id={`${id}-${i.id}`}
                value={v[i.id] ?? f.value}
                onChange={(e) => onChange({ ...v, [i.id]: e.target.value })}
                aria-describedby={describedBy(problems[`${f.key}/${i.id}`] && `${id}-${i.id}-p`)}
              >
                <Options options={f.options} />
              </select>
              <Problem id={`${id}-${i.id}-p`} text={problems[`${f.key}/${i.id}`]} />
            </span>
          </li>
        ))}
      </ul>
      <Problem id={`${id}-p`} text={problem} />
    </fieldset>
  );
}

// ---------------------------------------------------------------- rows a person adds

function RowsInput({ field: f, value, onChange, of, problems }: Props<"rows">) {
  const id = useId();
  const given = value as RowValue[];
  // One empty row to type in: rows with nothing in them are never sent.
  const rows = given.length > 0 ? given : [{}];
  const problem = problems[f.key];
  const list = useRef<HTMLUListElement>(null);
  const change = (i: number, key: string, x: string) => onChange(rows.map((r, k) => (k === i ? { ...r, [key]: x } : r)));
  const another = () => {
    flushSync(() => onChange([...rows, {}]));
    list.current?.lastElementChild?.querySelector<HTMLElement>("input, select")?.focus();
  };
  /** The server counts the rows it got, which are the ones with something in them. */
  const sentAt = (i: number) => rows.slice(0, i).filter((r) => !blankRow(r)).length;
  return (
    <fieldset className="iv-field" aria-label={of && nameOf(f.label, of)} aria-describedby={describedBy(f.hint && `${id}-h`, problem && `${id}-p`)} data-testid={`iv-field-${f.key}`}>
      <legend>
        <LabelText field={f} />
      </legend>
      <Hint id={`${id}-h`} text={f.hint} />
      <ul className="iv-rows" ref={list}>
        {rows.map((r, i) => {
          const wrong = (key: string) => (blankRow(r) ? undefined : problems[`${f.key}/${sentAt(i)}/${key}`]);
          const whole = blankRow(r) ? undefined : problems[`${f.key}/${sentAt(i)}`];
          return (
            <li key={i} data-testid={`iv-row-${i}`}>
              <div className="iv-row-fields">
                {f.columns.map((c) => {
                  const at = `${id}-${i}-${c.key}`;
                  const bad = wrong(c.key);
                  return (
                    <div key={c.key} className="field">
                      <label htmlFor={at}>
                        {c.label}
                        {!c.required && <span className="muted small"> (optional)</span>}
                      </label>
                      {c.options ? (
                        <PickBox
                          id={at}
                          options={c.options}
                          typed={c.typed}
                          max={c.max}
                          value={r[c.key] ?? ""}
                          onChange={(x) => change(i, c.key, x)}
                          label={`${c.label}, row ${i + 1}`}
                          required={c.required}
                          problem={!!bad}
                          testId={`iv-cell-${c.key}`}
                        />
                      ) : (
                        <input
                          id={at}
                          type="text"
                          value={r[c.key] ?? ""}
                          maxLength={c.max}
                          onChange={(e) => change(i, c.key, e.target.value)}
                          aria-label={`${c.label}, row ${i + 1}`}
                          aria-required={c.required}
                          aria-invalid={bad ? true : undefined}
                          aria-describedby={describedBy(bad && `${at}-p`)}
                          data-testid={`iv-cell-${c.key}`}
                        />
                      )}
                      <Problem id={`${at}-p`} text={bad} />
                    </div>
                  );
                })}
              </div>
              <Problem id={`${id}-${i}-p`} text={whole} />
              {(rows.length > 1 || !blankRow(r)) && (
                <button type="button" className="tiny" onClick={() => onChange(rows.filter((_, k) => k !== i))} aria-label={`Remove row ${i + 1}`}>
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length < f.max ? (
        <button type="button" className="add iv-add-row" onClick={another} disabled={blankRow(rows[rows.length - 1]!)} data-testid={`iv-add-${f.key}`}>
          + Add another
        </button>
      ) : (
        <p className="muted small">At most {f.max}.</p>
      )}
      <Problem id={`${id}-p`} text={problem} />
    </fieldset>
  );
}

// ---------------------------------------------------------------- key code

/** Files, and names in them. The suggestions are asked for once the field is on screen: they read the code, so no page asks ahead. */
function KeyCodeInput({ field: f, value, onChange, pending, card, of, problems, onOpenFile }: Props<"keyCode">) {
  const id = useId();
  const entries = value as KeyCodeEntry[];
  const [got, setGot] = useState<InterviewFilesAnswer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setGot(null);
    setFailed(null);
    api.interviewFiles(card).then(
      (r) => live && setGot(r),
      (e) => live && setFailed(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [card]);
  const full = entries.length >= f.max;
  const has = (e: KeyCodeEntry) => entries.some((x) => sameEntry(x, e));
  const add = (e: KeyCodeEntry) => {
    if (!full && !has(e)) onChange([...entries, e]);
  };
  const problem = problems[f.key];
  const hints = (got?.hints ?? []).filter((h) => !has({ path: h.path }));
  const files = (got?.files ?? []).filter((p) => !has({ path: p }));
  /** Picked and not added yet: it counts when the answer is saved. */
  const pick = files.includes(pending) ? pending : "";
  return (
    <fieldset className="iv-field key-code" aria-label={of && nameOf(f.label, of)} aria-describedby={describedBy(f.hint && `${id}-h`, problem && `${id}-p`)} data-testid={`iv-field-${f.key}`}>
      <legend>
        <LabelText field={f} />
      </legend>
      <Hint id={`${id}-h`} text={f.hint} />
      {entries.length > 0 && (
        <ul className="key-code-list" aria-label="Chosen">
          {entries.map((e, i) => (
            <li key={keyCodeLabel(e)} className="key-code-main">
              <button type="button" className="chip key-code-chip" onClick={() => onOpenFile(e.path, e.line ? { from: e.line, to: e.line } : undefined)} title={`Open ${e.path}`}>
                {keyCodeLabel(e)}
              </button>
              <button type="button" className="tiny" onClick={() => onChange(entries.filter((_, k) => k !== i))} aria-label={`Remove ${keyCodeLabel(e)}`}>
                Remove
              </button>
              {e.note && <span className="muted small">{e.note}</span>}
              <Problem id={`${id}-${i}-p`} text={problemUnder(problems, `${f.key}/${i}`)} />
            </li>
          ))}
        </ul>
      )}
      <Problem id={`${id}-p`} text={problem} />
      {full && (
        <p className="muted small" role="status">
          {f.max === 1 ? "One is enough here: remove it to take another." : `At most ${f.max}: remove one to add another.`}
        </p>
      )}
      <div role="status">
        {!got && !failed && <p className="muted small">Looking at the files of {f.name}…</p>}
        {failed && <p className="small key-code-warn">No suggestions: {failed}</p>}
        {got && got.hints.length === 0 && got.files.length === 0 && <p className="muted small">dp finds no file here that it may open.</p>}
        {got?.cut && <p className="muted small">{got.cut}</p>}
      </div>
      {!full && hints.length > 0 && (
        <ul className="key-code-list" aria-label="Suggested files" data-testid="iv-hints">
          {hints.map((h) => (
            <li key={h.path} className="key-code-main">
              <PathLink path={h.path} onOpenFile={onOpenFile} />
              <span className="muted small">{h.why}</span>
              <button type="button" className="tiny" onClick={() => add({ path: h.path })} aria-label={`Take it: ${h.path}`} data-testid={`iv-take-${h.path}`}>
                Take it
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && files.length > 0 && (
        <div className="row wrap">
          <label className="field iv-grow" htmlFor={`${id}-f`}>
            <span>One of its files</span>
            <select id={`${id}-f`} value={pick} onChange={(e) => onChange(undefined, e.target.value)} data-testid="iv-file-pick">
              <option value="">Choose a file</option>
              {files.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!pick} onClick={() => onChange([...entries, { path: pick }], "")} data-testid="iv-file-add">
            Add
          </button>
          {got && got.more > 0 && <span className="muted small">{plural(got.more, "more file")} not listed: search for a name in them.</span>}
        </div>
      )}
      {!full && <NameSearch card={card} has={has} onAdd={add} onOpenFile={onOpenFile} />}
    </fieldset>
  );
}

/** Find a name in the card's own code, and take its file or its line. */
function NameSearch({ card, has, onAdd, onOpenFile }: { card: string; has(e: KeyCodeEntry): boolean; onAdd(e: KeyCodeEntry): void; onOpenFile: OpenFile }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CodeSearchResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      setResult(await api.interviewSearch(card, text));
    } catch (e) {
      setResult(null);
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const take = (e: KeyCodeEntry, label: string) =>
    has(e) ? (
      <span className="muted small">Taken</span>
    ) : (
      <button type="button" className="tiny" onClick={() => onAdd(e)} aria-label={`Take it: ${label}`}>
        Take it
      </button>
    );
  return (
    <div className="key-code-search" data-testid="iv-search">
      <form
        className="row"
        role="search"
        aria-label="Find a name in this code"
        onKeyDown={ownEnter}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="field iv-grow">
          <span>Find a name in it</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="a function, class or type" data-testid="iv-search-q" />
        </label>
        <button type="submit" disabled={!q.trim()} data-testid="iv-search-run">
          Search
        </button>
      </form>
      <div role="status">
        {busy && <p className="muted small">Searching…</p>}
        {problem && <p className="small key-code-warn">Search problem: {problem}</p>}
        {result && !busy && (
          <p className="muted small">
            {result.files.length === 0 ? `No file holds “${result.query}”.` : `${plural(result.files.length, "file")}${result.more ? " or more" : ""} with “${result.query}”.`}
            {result.cut ? ` ${result.cut}` : ""}
          </p>
        )}
      </div>
      {result && result.files.length > 0 && (
        <ul className="key-code-results" aria-label={`Search results for ${result.query}`}>
          {result.files.map((r) => (
            <li key={r.path} className="key-code-result">
              <div className="key-code-main">
                <PathLink path={r.path} onOpenFile={onOpenFile} />
                {take({ path: r.path }, r.path)}
              </div>
              <ul className="key-code-lines">
                {r.lines.map((l) => {
                  const entry = linePin(r.path, l);
                  return (
                    <li key={l.line} className="key-code-line">
                      <span className="muted small key-code-lineno">{l.line}</span>
                      <code className="key-code-linetext">{l.text}</code>
                      {entry && take(entry, `${entry.name} in ${r.path}`)}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- files named as context

const sameRef = (a: InterviewFileRef, b: InterviewFileRef): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Files a person names beside an answer or a part: a path in the code, or a path on their computer that dp stores as text and never opens here. */
export function FileRefs({ files, onChange, onOpenFile }: { files: readonly InterviewFileRef[]; onChange: ((files: InterviewFileRef[]) => void) | null; onOpenFile: OpenFile }) {
  const [picking, setPicking] = useState(false);
  const { canOpen } = useLocalFiles();
  const codeOff = useCodeOff();
  const codeOffId = useId();
  const add = (f: InterviewFileRef) => {
    if (!files.some((x) => sameRef(x, f))) onChange?.([...files, f]);
  };
  const row = (f: InterviewFileRef): ReactNode =>
    "code" in f ? (
      <PathLink path={f.code} onOpenFile={onOpenFile} />
    ) : (
      <span>
        {f.name} <span className="muted small iv-text">{f.local}</span> <CopyButton text={f.local} label="Copy path" className="tiny" />
      </span>
    );
  return (
    <div className="iv-files">
      {files.length > 0 && (
        <ul className="import-list" aria-label="Files" data-testid="iv-files">
          {files.map((f, i) => (
            <li key={JSON.stringify(f)}>
              {row(f)}
              {onChange && (
                <button type="button" className="tiny" onClick={() => onChange(files.filter((_, k) => k !== i))} aria-label={`Remove ${"code" in f ? f.code : f.name}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {onChange &&
        (files.length < FILES_MAX ? (
          <div className="row wrap">
            <button
              type="button"
              className="small"
              onClick={() => !codeOff && setPicking(true)}
              aria-disabled={codeOff ? true : undefined}
              aria-describedby={codeOff ? codeOffId : undefined}
              data-testid="iv-add-code-file"
            >
              Add a file of this code
            </button>
            <ReferenceLocalButton
              onAdd={(f) => {
                add(f);
                return true;
              }}
              note={homePathText(canOpen)}
            />
            {codeOff && (
              <span className="muted small" id={codeOffId}>
                {codeOff}
              </span>
            )}
          </div>
        ) : (
          <p className="muted small">At most {FILES_MAX} files.</p>
        ))}
      {picking && (
        <CodePicker
          filesOnly
          onPick={(p) => {
            add({ code: p });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}
