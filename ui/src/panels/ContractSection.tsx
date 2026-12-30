/**
 * The Contract section of a relationship (Wave 13): what this relationship uses of contracts that others carry, the contracts it
 * carries itself (edited in place), and for each of them everybody who reads what it describes, with "Mark as checked".
 * What is stored comes from the model (`Relationship.contracts`); states come from the server (`useContracts`).
 */

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { contractKindWords, contractText, contractWords } from "../../../src/shared/contractText";
import { api } from "../api";
import { useCodeOff } from "../common/codeOff";
import { cannotTellWords, checkedWords, consumersInOrder, markableOf, rowOf, STATE_ICON, STATE_WORD, toSend, usedBy, isMarkable, isToLookAt, refKey, type UsedItem } from "../common/contractsText";
import { Icon } from "../common/icons";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { VisibleOnly } from "../common/Visibility";
import type { ContractsApi } from "../hooks/useContracts";
import {
  CONTRACT_DIRECTIONS,
  CONTRACT_KINDS,
  CONTRACT_MARKS_MAX,
  CONTRACT_POINTER_MAX,
  CONTRACTS_MAX,
  type AppState,
  type ContractDirection,
  type ContractItem,
  type ContractRef,
  type ContractRow,
  type Relationship,
} from "../types";
import { CodePicker } from "./CodePickers";

/** The row of one thing for one consumer: an operation has the same ID for everybody who uses it. */
const rowId = (item: ContractItem): string => `${item.consumer.relationshipId} ${item.id}`;

/** What the panels need to show and mark contracts. */
export interface ContractsPanel {
  api: ContractsApi;
  /** Mark things of one relationship as checked, each with what was shown of it. False: refused, and the list is asked again. */
  mark(relationshipId: string, items: { id: string; hash: string | null }[]): Promise<boolean>;
  /** Show the line of a relationship. */
  onShowLine(relationshipId: string): void;
  /** A badge on the diagram or a consumer's name was pressed: open the section of this relationship. App gives it the focus. */
  focus: { relationshipId: string; seq: number } | null;
}

type Kind = (typeof CONTRACT_KINDS)[number];

const isKind = (k: string): k is Kind => (CONTRACT_KINDS as readonly string[]).includes(k);

const DIRECTION_WORD: Record<ContractDirection, string> = {
  response: "What it answers (response)",
  request: "What it takes (request)",
  message: "A message it publishes",
  data: "Data it writes",
};

const directionsOf = (kind: Kind): readonly ContractDirection[] => (kind === "openapi" ? ["response", "request"] : CONTRACT_DIRECTIONS);

/** The entry a form describes, or why it cannot be saved yet. */
function entryOf(kind: Kind, file: string, pointer: string, direction: string): ContractRef | string {
  if (kind !== "sample" && !file.trim()) return "Name the file.";
  if (kind === "jsonschema" && !direction) return "Say which way the data goes.";
  return {
    kind,
    ...(file.trim() ? { file: file.trim() } : {}),
    ...(pointer.trim() && kind !== "sample" ? { pointer: pointer.trim() } : {}),
    ...(direction ? { direction: direction as ContractDirection } : {}),
  };
}

/** Add a contract, or change one: nothing is sent until Save, since some changes are only whole (a JSON Schema needs a direction). */
function ContractForm({ initial, label, onSave, onCancel }: { initial?: ContractRef; label: string; onSave(ref: ContractRef): Promise<boolean>; onCancel(): void }) {
  const start = { kind: initial && isKind(initial.kind) ? initial.kind : ("openapi" as Kind), file: initial?.file ?? "", pointer: initial?.pointer ?? "", direction: initial?.direction ?? "" };
  const [form, setForm] = useState(start);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const codeOff = useCodeOff();
  const { kind, file, pointer, direction } = form;
  const entry = entryOf(kind, file, pointer, direction);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  const confirmLeave = useUnsavedGuard(dirty, { scope: "selection", message: "The contract is not saved.", onDiscard: onCancel });
  const setKind = (next: Kind) =>
    setForm((f) => ({
      ...f,
      kind: next,
      pointer: next === "sample" ? "" : f.pointer,
      // A direction the new kind has stays; a JSON Schema needs one.
      direction: directionsOf(next).includes(f.direction as ContractDirection) ? f.direction : next === "jsonschema" ? "response" : "",
    }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || typeof entry === "string") return;
    setBusy(true);
    if (!(await onSave(entry))) setBusy(false);
  };
  return (
    <form
      className="contract-form"
      aria-label={label}
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || picking) return;
        e.preventDefault();
        e.stopPropagation();
        void confirmLeave().then((yes) => yes && onCancel());
      }}
    >
      <label className="field">
        <span>Kind</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} autoFocus data-testid="contract-kind">
          {CONTRACT_KINDS.map((k) => (
            <option key={k} value={k}>
              {k === "sample" ? "Sample (example data)" : `${contractKindWords(k)} (JSON)`}
            </option>
          ))}
        </select>
      </label>
      <div className="field">
        <label htmlFor={`${id}-file`}>
          <span>{kind === "sample" ? "File (optional)" : "File, from the code folder"}</span>
        </label>
        <div className="row">
          <input
            id={`${id}-file`}
            className="grow"
            value={file}
            placeholder={kind === "sample" ? "" : "api/openapi.json"}
            aria-required={kind !== "sample"}
            aria-describedby={typeof entry === "string" ? `${id}-why` : kind === "sample" && !file.trim() ? `${id}-sample` : undefined}
            onChange={(e) => setForm({ ...form, file: e.target.value })}
            data-testid="contract-file"
          />
          {codeOff === null && (
            <button type="button" className="small" onClick={() => setPicking(true)} aria-label="Choose a file" data-testid="contract-choose">
              Choose…
            </button>
          )}
        </div>
        {kind === "sample" && !file.trim() && (
          <span id={`${id}-sample`} className="muted small">
            Uses the example data of this relationship.
          </span>
        )}
      </div>
      {picking && (
        <CodePicker
          filesOnly
          accept={(name) => name.toLowerCase().endsWith(".json")}
          onPick={(path) => {
            setForm((f) => ({ ...f, file: path }));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <label className="field">
        <span>Direction</span>
        <select value={direction} onChange={(e) => setForm({ ...form, direction: e.target.value })} data-testid="contract-direction">
          {kind === "openapi" && <option value="">Requests and responses</option>}
          {kind === "sample" && <option value="">Not said</option>}
          {directionsOf(kind).map((d) => (
            <option key={d} value={d}>
              {DIRECTION_WORD[d]}
            </option>
          ))}
        </select>
      </label>
      {kind !== "sample" && (
        <details open={!!initial?.pointer}>
          <summary className="small">Advanced: place in the file</summary>
          <label className="field">
            <span>JSON pointer</span>
            <input
              value={pointer}
              maxLength={CONTRACT_POINTER_MAX}
              placeholder={kind === "openapi" ? "/paths/~1orders/get" : "/definitions/Order"}
              onChange={(e) => setForm({ ...form, pointer: e.target.value })}
              aria-describedby={`${id}-pointer`}
              data-testid="contract-pointer"
            />
          </label>
          <p id={`${id}-pointer`} className="muted small">
            {kind === "openapi"
              ? "One operation; in a path, write / as ~1. Empty: the operations that the endpoints of the relationships name."
              : "The schema inside the file. Empty: the whole document."}
          </p>
        </details>
      )}
      <div className="row">
        <button
          type="submit"
          className="primary small"
          disabled={typeof entry === "string"}
          aria-describedby={typeof entry === "string" ? `${id}-why` : undefined}
          aria-busy={busy}
          data-testid="contract-save"
        >
          Save
        </button>
        <button type="button" className="small" onClick={() => void confirmLeave().then((yes) => yes && onCancel())} data-testid="contract-cancel">
          Cancel
        </button>
        {typeof entry === "string" && (
          <span id={`${id}-why`} className="muted small">
            {entry}
          </span>
        )}
      </div>
    </form>
  );
}

export function StateBadge({ state }: { state: ContractItem["state"] }) {
  return (
    <span className={`contract-state ${state}`}>
      <Icon name={STATE_ICON[state]} size={12} /> {STATE_WORD[state]}
    </span>
  );
}

export function ContractSection({
  rel,
  state,
  mutate,
  panel,
  title = "Contract",
}: {
  rel: Relationship;
  state: AppState;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  panel: ContractsPanel;
  title?: string;
}) {
  const { data, shown, error } = panel.api;
  const used = usedBy(data, rel.id);
  const stored = rel.contracts;
  const editable = !state.readOnly;
  const canMark = panel.api.can && editable;
  const count = stored.length + used.length;
  const toLook = used.filter((u) => isToLookAt(u.item)).length + stored.reduce((n, ref) => n + (rowOf(data, rel.id, ref)?.items.filter(isToLookAt).length ?? 0), 0);
  // Open when there is something in it, unless the person said otherwise.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? count > 0;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  /** What was marked last, by the IDs of its rows. */
  const [done, setDone] = useState<string[] | null>(null);
  const root = useRef<HTMLElement>(null);
  const head = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const bodyId = useId();

  const focusSeq = panel.focus?.relationshipId === rel.id ? panel.focus.seq : 0;
  useEffect(() => {
    if (focusSeq) setChoice(true);
  }, [focusSeq]);

  // The button that was pressed goes with the mark: the focus goes to the row it was on, or to the head when that went too (an operation that is gone).
  useEffect(() => {
    if (!done) return;
    (root.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(done[0]!)}"]`) ?? head.current)?.focus();
  }, [done]);

  // Read out while it is so: none of what was marked can be marked again. Forgotten once one can, by an undo or a file that changed again.
  const holds = done !== null && !data?.contracts.some((c) => c.items.some((i) => isMarkable(i) && done.includes(rowId(i))));
  const held = useRef(false);
  useEffect(() => {
    if (held.current && !holds) setDone(null);
    held.current = holds;
  }, [holds]);
  const said = !holds ? "" : done.length === 1 ? "Marked as checked." : `${done.length} marked as checked.`;

  const mark = useCallback(
    async (items: ContractItem[]) => {
      if (!items.length) return;
      setDone(null);
      if (await panel.mark(items[0]!.consumer.relationshipId, toSend(items))) setDone(items.map(rowId));
    },
    [panel],
  );

  const save = async (next: ContractRef[]) => {
    // Open also when the last contract is removed, so that "Add a contract" is there to take the focus.
    setChoice(true);
    setDone(null);
    return mutate(() => api.updateRelationship(rel.id, { contract: next }));
  };
  const backToAdd = () => window.setTimeout(() => (add.current ?? head.current)?.focus(), 0);
  /** Back to the "Change" button of the card that was worked on. */
  const backToCard = (index: number) =>
    window.setTimeout(
      () => (root.current?.querySelectorAll('[data-testid="contract-card"]')[index]?.querySelector<HTMLElement>('[data-testid="contract-edit"]') ?? add.current ?? head.current)?.focus(),
      0,
    );

  const markButton = (item: ContractItem) =>
    canMark &&
    isMarkable(item) && (
      <button
        type="button"
        className="small"
        onClick={() => void mark([item])}
        aria-label={`Mark as checked: ${item.what} for ${item.consumer.name}`}
        data-testid={`contract-mark-${item.consumer.relationshipId}`}
      >
        Mark as checked
      </button>
    );

  const itemRow = (item: ContractItem, who: ReactNode) => (
    <li key={item.id} className="contract-item" data-row={rowId(item)} tabIndex={-1} data-testid={`contract-item-${item.consumer.relationshipId}`}>
      <div className="contract-item-head">
        <StateBadge state={item.state} />
        <span className="contract-what">{item.what}</span>
      </div>
      {who}
      {item.state !== "same" && item.text !== "Not checked yet." && <p className="small">{item.text}</p>}
      {item.state === "same" && item.text !== "As it was when it was checked." && <p className="small">{item.text}</p>}
      {item.checked && <p className="muted small">{checkedWords(item.checked)}</p>}
      {item.acknowledged && <p className="muted small">Acknowledged on the Findings page.</p>}
      {markButton(item)}
    </li>
  );

  const usedRow = ({ row, item }: UsedItem) =>
    itemRow(
      item,
      <p className="small muted">
        From{" "}
        <button type="button" className="link small" onClick={() => panel.onShowLine(row.relationshipId)} title="Show the relationship that has the contract">
          {row.producers.map((p) => p.name).join(", ") || "another relationship"}
        </button>
        {" · "}
        {contractWords(row.ref)}
      </p>,
    );

  const markAll = (consumer: string, items: ContractItem[], name: string) =>
    canMark &&
    items.length > 1 &&
    (items.length > CONTRACT_MARKS_MAX ? (
      <p className="muted small">
        dp keeps at most {CONTRACT_MARKS_MAX} checks for one relationship, and there are {items.length} here: mark those you looked at, or point the contract at fewer operations.
      </p>
    ) : (
      <button type="button" className="small" onClick={() => void mark(items)} aria-label={`Mark all as checked: ${items.length} for ${name}`} data-testid={`contract-mark-all-${consumer}`}>
        Mark all as checked
      </button>
    ));

  const consumers = (row: ContractRow) => {
    const items = consumersInOrder(row);
    const by = new Map<string, ContractItem[]>();
    for (const i of items) by.set(i.consumer.relationshipId, [...(by.get(i.consumer.relationshipId) ?? []), i]);
    return (
      <>
        {items.length > 0 && <div className="contract-sub">For each consumer</div>}
        {[...by].map(([line, list]) => (
          <div key={line}>
            <div className="small">
              {line === rel.id ? (
                <span>
                  {list[0]!.consumer.name} <span className="muted">(this relationship)</span>
                </span>
              ) : (
                <button type="button" className="link small" onClick={() => panel.onShowLine(line)} title="Show this consumer's relationship" data-testid={`contract-consumer-${line}`}>
                  {list[0]!.consumer.name}
                </button>
              )}
            </div>
            <ul role="list">{list.map((i) => itemRow(i, null))}</ul>
            {markAll(line, list.filter(isMarkable), list[0]!.consumer.name)}
          </div>
        ))}
        {row.cannotTell > 0 && (
          <p className="muted small" data-testid="contract-cannot-tell">
            {cannotTellWords(row.cannotTell)} <VisibleOnly on={!!state.partial} />
          </p>
        )}
      </>
    );
  };

  const ownLineMarkable = markableOf(data, rel.id);

  return (
    <section className="p-section contracts" ref={root} data-contracts={rel.id} data-part="dp.contract" data-testid="sec-rel-contracts">
      <button type="button" ref={head} className="p-section-head" onClick={() => setChoice(!open)} aria-expanded={open} aria-controls={open ? bodyId : undefined} data-unfold>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {title}
        {count ? <span className="count">{count}</span> : null}
        {toLook > 0 && <span className="contract-head-look">{toLook} to look at</span>}
      </button>
      <p className="visually-hidden" role="status" data-testid="contract-said">
        {said}
      </p>
      {open && (
        <div className="p-section-body" id={bodyId}>
          {!shown &&
            stored.map((ref) => (
              <p key={refKey(ref)} className="small" data-testid="contract-reference">
                {contractText(ref)}
              </p>
            ))}
          {shown && (
            <>
              {error && (
                <p className="error small" role="alert">
                  Could not load the contracts: {error}
                </p>
              )}
              {!data && !error && count > 0 && <p className="muted small">Checking…</p>}
              {data?.notChecked && stored.length > 0 && <p className="muted small">{data.notChecked}</p>}
              {used.length > 0 && (
                <div data-testid="contract-used">
                  <div className="contract-sub">What this relationship uses</div>
                  <ul role="list">{used.map(usedRow)}</ul>
                  {markAll(rel.id, ownLineMarkable, used[0]!.item.consumer.name)}
                </div>
              )}
              {stored.map((ref, i) => {
                const key = refKey(ref);
                const row = rowOf(data, rel.id, ref);
                return (
                  <div key={key} className="contract-card" data-part={i} data-testid="contract-card">
                    <div className="contract-title">{contractText(ref)}</div>
                    {ref.kind === "sample" && !ref.file && <p className="muted small">Uses the example data of this relationship.</p>}
                    {!isKind(ref.kind) && <p className="muted small">This version of dp cannot read it, and keeps it as it is.</p>}
                    {editable &&
                      isKind(ref.kind) &&
                      (editing === key ? (
                        <ContractForm
                          initial={ref}
                          label={`Change the contract: ${contractText(ref)}`}
                          onSave={async (next) => {
                            const ok = await save(stored.map((x, j) => (j === i ? next : x)));
                            if (ok) {
                              setEditing(null);
                              backToCard(i);
                            }
                            return ok;
                          }}
                          onCancel={() => {
                            setEditing(null);
                            backToCard(i);
                          }}
                        />
                      ) : (
                        <div className="row">
                          <button type="button" className="small" onClick={() => setEditing(key)} aria-label={`Change the contract: ${contractText(ref)}`} data-testid="contract-edit">
                            Change
                          </button>
                          <button
                            type="button"
                            className="small"
                            onClick={() => void save(stored.filter((_, j) => j !== i)).then((ok) => ok && backToAdd())}
                            aria-label={`Remove the contract: ${contractText(ref)}`}
                            data-testid="contract-remove"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    {row && row.problems.length > 0 && (
                      <ul role="list" data-testid="contract-problems">
                        {row.problems.map((p, n) => (
                          <li key={n} className="small contract-problem">
                            <Icon name="warning" size={12} /> {p.text}
                          </li>
                        ))}
                      </ul>
                    )}
                    {row && consumers(row)}
                  </div>
                );
              })}
            </>
          )}
          {count === 0 && !adding && <p className="muted small">A contract is a file that says what travels along this relationship. With one, dp says when it changes and who reads it.</p>}
          {editable &&
            (adding ? (
              <ContractForm
                label="Add a contract"
                onSave={async (next) => {
                  const ok = await save([...stored, next]);
                  if (ok) {
                    setAdding(false);
                    backToAdd();
                  }
                  return ok;
                }}
                onCancel={() => {
                  setAdding(false);
                  backToAdd();
                }}
              />
            ) : stored.length < CONTRACTS_MAX ? (
              <button type="button" ref={add} className="small contract-add" onClick={() => setAdding(true)} data-testid="contract-add">
                Add a contract
              </button>
            ) : (
              <p className="muted small">A relationship holds at most {CONTRACTS_MAX} contracts.</p>
            ))}
        </div>
      )}
    </section>
  );
}
