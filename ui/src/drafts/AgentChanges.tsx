/** "What the agent changed" (Wave 36, DRF-03): a person goes through what their coding agent did in a draft, tweaks it, takes single changes out, or puts the draft back to before all of them. */
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { CHANGE_LABEL } from "../colourOverlays";
import { useColours } from "../hooks/useTheme";
import { Icon } from "../common/icons";
import { errorMessage, notify } from "../common/notify";
import { useAgentChanges } from "../hooks/useAgentChanges";
import { useFocusKept } from "../hooks/useFocusKept";
import { Modal } from "../panels/formParts";
import type { AgentChangesResponse, AppState, ObjectChange, TakenOut } from "../types";
import {
  agentGroups,
  canTake,
  idsGone,
  inDraft,
  noRunWords,
  putBackNotice,
  putBackWords,
  rowWords,
  runHead,
  runOption,
  sameTake,
  sinceWords,
  STALE_WORDS,
  stateWords,
  stepTo,
  STILL_LISTED,
  takeEffects,
  takenWords,
  takeVerb,
  type AgentRow,
  type TakeEffects,
} from "./agentChangesText";
import { FieldDiff } from "./ChangeList";
import { GROUP_LABEL, kindLabel } from "./changeWords";

/** From this many lines on, a list of what goes along starts folded after the first few. */
const LINES_SHOWN = 5;
/** The changes with a panel or an editor of their own. The others are looked at here only. */
const EDITABLE: readonly ObjectChange["type"][] = ["element", "relationship", "flow", "decision", "sticky"];

export function AgentChanges({
  draftId,
  state,
  settled,
  mayEdit,
  selected,
  mutate,
  onRefresh,
  onShow,
  onEdit,
  beforeGone,
  onPutBack,
  onClose,
}: {
  draftId: string;
  state: AppState;
  /** No edit of this page is on its way (`useModel`). */
  settled: boolean;
  /** The person may change this draft: else everything can be read, and nothing is offered. */
  mayEdit: boolean;
  /** Something is selected, whose panel stands below. */
  selected: boolean;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  onRefresh(): Promise<void>;
  /** Show a change on its diagram; false when the person stays with unsaved work. */
  onShow(change: ObjectChange): Promise<boolean>;
  /** Go on to the panel or the editor of what is shown. */
  onEdit(change: ObjectChange): void;
  /** Asked before these elements and relationships go (null: anything may): false changes nothing. */
  beforeGone(ids: ReadonlySet<string> | null): Promise<boolean>;
  /** The draft is back as it was; the app closes this and says so. */
  onPutBack(notice: string): void;
  onClose(): void;
}) {
  const changes = useAgentChanges({ draftId, state, settled, mutate });
  const { data, error } = changes;
  const groups = useMemo(() => (data ? agentGroups(data) : []), [data]);
  const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const run = data?.runs.find((r) => r.run === data.run);
  const [current, setCurrent] = useState<string | null>(null);
  /** The live text names the change too: only where the keyboard stays at Previous and Next. A change that takes the focus is read out by that. */
  const [named, setNamed] = useState(false);
  /** The person goes through the changes: the list keeps to the top part of the panel, also at a change that nothing on the diagram stands for. */
  const [walking, setWalking] = useState(false);
  const [ask, setAsk] = useState<{ key: string; take: TakenOut } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** What was done, or why it was not: only while the draft is the one it was said of. */
  const [said, setSaid] = useState<{ version: string | undefined; lines: string[] } | null>(null);
  const [back, setBack] = useState<AgentChangesResponse | null>(null);
  const box = useRef<HTMLElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const id = useId();
  useFocusKept(box, true);

  const limited = selected || walking;
  const find = (key: string, what: string) => [...(box.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])].find((el) => el.dataset.key === key)?.querySelector<HTMLElement>(what);
  // In the short list the current change stands right under the bar that stays in place.
  useLayoutEffect(() => {
    const at = current === null ? null : find(current, "[data-focus-home]")?.closest<HTMLElement>("[data-key]");
    const bar = box.current?.querySelector<HTMLElement>(".agent-bar");
    if (!limited || !at || !bar || !box.current) return;
    box.current.scrollTop += at.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
  }, [current, limited]);
  // What the keyboard reaches is not scrolled under that bar, which is as high as what it says.
  useLayoutEffect(() => {
    const bar = box.current?.querySelector<HTMLElement>(".agent-bar");
    if (box.current && bar) box.current.style.scrollPaddingTop = `${bar.offsetHeight}px`;
  });

  const go = async (key: string, byBar = false): Promise<boolean> => {
    const row = rows.find((r) => r.key === key);
    if (!row || !(await onShow(row.change))) return false;
    setWalking(true);
    setNamed(byBar);
    setCurrent(key);
    return true;
  };
  const keys = rows.map((r) => r.key);
  const [before, after] = [stepTo(keys, current, -1), stepTo(keys, current, 1)];
  const step = async (key: string | null) => {
    // The keyboard goes along to the change; from the bar, which stays in place, it does not.
    const at = document.activeElement;
    const along = !!box.current?.contains(at) && !at?.closest(".agent-bar");
    if (key !== null && (await go(key, !along)) && along) find(key, "[data-focus-home]")?.focus({ preventScroll: true });
  };

  const closeAsk = () => {
    const key = ask?.key;
    flushSync(() => setAsk(null));
    if (key) (find(key, '[data-testid="agent-take"]') ?? find(key, "[data-focus-home]"))?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape" && ask) {
      e.stopPropagation();
      return closeAsk();
    }
    if (!e.key.startsWith("Arrow") || e.target instanceof HTMLSelectElement) return;
    // The keys stay here, with Shift too: they would move the box that is selected on the diagram.
    e.stopPropagation();
    if (e.shiftKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    void step(e.key === "ArrowDown" ? after : before);
  };

  /** The draft is another one than the page showed: show it, say so, and do nothing until the person has looked. */
  const tellStale = async () => {
    await onRefresh();
    const now = await changes.whenCalm();
    flushSync(() => {
      setAsk(null);
      setBack(null);
      setBusy(null);
      setSaid({ version: now?.version, lines: [STALE_WORDS] });
    });
    status.current?.focus();
  };

  const take = async (key: string, agreed: TakenOut | null) => {
    if (busy) return;
    setBusy(key);
    setSaid(null);
    try {
      // What the person typed just before is their own change, and is stored first.
      if (!(await changes.whenCalm())) return;
      const { answer, stale } = await changes.ask(key);
      if (stale) return await tellStale();
      const row = agentGroups(answer)
        .flatMap((g) => g.rows)
        .find((r) => r.key === key);
      if (!row || !answer.take) return;
      if (!(agreed && sameTake(agreed, answer.take)) && takeEffects(row, answer.take).any) {
        const plan = { key, take: answer.take };
        // No longer busy in the same step: a press on the question that has just appeared counts.
        flushSync(() => {
          setAsk(plan);
          setBusy(null);
        });
        return find(key, ".agent-ask")?.focus();
      }
      if (!(await beforeGone(idsGone(answer.take)))) return;
      const done = await changes.takeOut(key, answer);
      if (done === "stale") return await tellStale();
      if (!done) return;
      setAsk(null);
      setSaid({ version: done.version, lines: takenWords(row, done) });
    } catch (e) {
      notify.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const openPutBack = async () => {
    if (busy) return;
    setSaid(null);
    const now = await changes.whenCalm();
    if (now?.run) setBack(now);
  };
  const putBack = async (of: AgentChangesResponse, notice: string) => {
    if (busy) return;
    setBusy("back");
    try {
      if (!(await beforeGone(null))) return;
      const done = await changes.putBack(of);
      if (done === "stale") return await tellStale();
      if (done) onPutBack(notice);
    } finally {
      setBusy(null);
    }
  };

  const since = data ? sinceWords(data) : null;
  const backRun = back?.runs.find((r) => r.run === back.run);
  const plannedFiles = state.drafts.find((d) => d.id === draftId)?.plannedFiles ?? 0;
  const at = current === null ? -1 : keys.indexOf(current);
  return (
    <>
      <section ref={box} className={`agent-changes${limited ? " limited" : ""}`} aria-labelledby={`${id}-head`} onKeyDown={onKeyDown} data-testid="agent-changes">
        <div className="agent-head">
          <h3 id={`${id}-head`} className="panel-subtitle" tabIndex={-1} data-focus-home data-testid="agent-title">
            What the agent changed
          </h3>
          <button type="button" className="ghost icon" onClick={onClose} aria-label="Close what the agent changed" title="Close" data-testid="agent-close">
            <Icon name="close" size={14} />
          </button>
        </div>
        {error && (
          <p className="error-text small" role="alert">
            {error}
          </p>
        )}
        {!data && !error && <p className="muted small">Loading…</p>}
        {data && data.runs.length > 1 && (
          <label className="field">
            <span>Changes made in one go</span>
            <select
              value={data.run ?? ""}
              onChange={(e) => {
                setCurrent(null);
                setAsk(null);
                changes.pickRun(Number(e.target.value));
              }}
              data-testid="agent-run"
            >
              {data.run === null && <option value="">None can be used</option>}
              {data.runs.map((r, i) => (
                <option key={r.run} value={r.run} disabled={!r.usable}>
                  {runOption(r, i, data.runs)}
                </option>
              ))}
            </select>
          </label>
        )}
        {data && !run && (
          <>
            <p className="small" data-testid="agent-no-run">
              {noRunWords(data.runs)}
            </p>
            <p className="muted small">{STILL_LISTED}</p>
          </>
        )}
        {run?.usable && (
          <>
            <p className="small" data-testid="agent-about">
              {runHead(run)}
              {since && <span data-testid="agent-since"> {since}</span>}
            </p>
            {mayEdit && (
              <div className="row wrap">
                <button
                  type="button"
                  className="small"
                  onClick={() => void openPutBack()}
                  aria-disabled={!!busy || undefined}
                  title="Put the draft back to how it was before the agent began"
                  data-testid="agent-put-back"
                >
                  Put back…
                </button>
              </div>
            )}
          </>
        )}
        <div className="agent-bar">
          {rows.length > 0 && (
            <div className="agent-walk">
              <button type="button" className="small" onClick={() => void step(before)} aria-disabled={before === null || undefined} title="The change before (arrow up)" data-testid="agent-previous">
                Previous
              </button>
              <span className="small" aria-live="polite" aria-atomic="true" data-testid="agent-at">
                {at < 0 ? (
                  `${rows.length} ${rows.length === 1 ? "change" : "changes"}`
                ) : (
                  <>
                    {at + 1} of {rows.length}
                    {named && <span className="visually-hidden">: {rowWords(rows[at]!)}</span>}
                  </>
                )}
              </span>
              <button type="button" className="small" onClick={() => void step(after)} aria-disabled={after === null || undefined} title="The next change (arrow down)" data-testid="agent-next">
                Next
              </button>
            </div>
          )}
          {/* Always there, so that a screen reader hears it when the text comes. */}
          <div ref={status} className="agent-said small" role="status" tabIndex={-1} data-testid="agent-said">
            {said && said.version === data?.version && said.lines.map((line) => <p key={line}>{line}</p>)}
          </div>
        </div>
        {run?.usable && rows.length === 0 && <p className="muted small">The agent only moved boxes or changed how they look.</p>}
        {groups.map((g) => (
          <div key={g.group} className="change-list">
            <h4>
              {GROUP_LABEL[g.group]} <span className="muted">{g.rows.length}</span>
            </h4>
            <ul>
              {g.rows.map((row) => (
                <Row
                  key={row.key}
                  row={row}
                  there={inDraft(row.change, state)}
                  mayEdit={mayEdit}
                  current={row.key === current}
                  busy={busy}
                  ask={ask?.key === row.key ? takeEffects(row, ask.take) : null}
                  onPick={() => void go(row.key)}
                  onEdit={async () => (await go(row.key)) && onEdit(row.change)}
                  onTake={() => void take(row.key, null)}
                  onAgree={() => ask && void take(row.key, ask.take)}
                  onCancel={closeAsk}
                />
              ))}
            </ul>
          </div>
        ))}
      </section>
      {/* Beside the section and not in it: a dialog in a part that stays in place would lie under the diagram. */}
      {back && backRun?.usable && (
        <PutBackDialog
          words={putBackWords(
            backRun,
            agentGroups(back).flatMap((g) => g.rows),
            back,
            plannedFiles,
          )}
          busy={busy === "back"}
          onClose={() => setBack(null)}
          onConfirm={() => void putBack(back, putBackNotice(backRun.made && !plannedFiles))}
        />
      )}
    </>
  );
}

function Row({
  row,
  there,
  mayEdit,
  current,
  busy,
  ask,
  onPick,
  onEdit,
  onTake,
  onAgree,
  onCancel,
}: {
  row: AgentRow;
  /** Whether the draft has the object now (`inDraft`). */
  there: boolean | null;
  mayEdit: boolean;
  current: boolean;
  /** The key of the row that something is done with. */
  busy: string | null;
  /** What taking it out does beside, while the person is asked about it. */
  ask: TakeEffects | null;
  onPick(): void;
  onEdit(): void;
  onTake(): void;
  onAgree(): void;
  onCancel(): void;
}) {
  const colours = useColours();
  const { change } = row;
  const words = stateWords(row, there);
  const editable = EDITABLE.includes(change.type) && row.state !== "out" && there !== false && !(change.change === "removed" && there === null);
  const takeable = canTake(row, there);
  return (
    <li className="agent-row" data-key={row.key} data-state={row.state} data-testid="agent-row">
      <button type="button" className="link change-item" onClick={onPick} aria-current={current || undefined} title="Show on the diagram" data-focus-home data-testid="agent-name">
        <span className="dot" style={{ background: colours.change[change.change] }} />
        <span className="change-name">{change.name}</span>
        <span className="muted small">
          {kindLabel(change)} · {CHANGE_LABEL[change.change].toLowerCase()}
        </span>
      </button>
      {/* What a contract said is known by its hash only. */}
      {change.fields
        .filter((f) => f.field !== "content")
        .map((f) => (
          <FieldDiff key={f.field} f={f} added={change.change === "added"} />
        ))}
      {words && (
        <p className="small agent-state" data-testid="agent-state">
          {words}
        </p>
      )}
      {mayEdit && ask ? (
        <Ask effects={ask} name={change.name} busy={busy === row.key} onAgree={onAgree} onCancel={onCancel} />
      ) : (
        mayEdit &&
        (editable || takeable) && (
          <div className="row wrap">
            {editable && (
              <button type="button" className="small" onClick={onEdit} aria-label={`Edit ${change.name}`} data-testid="agent-edit">
                Edit
              </button>
            )}
            {takeable && (
              <button
                type="button"
                className="small"
                onClick={onTake}
                aria-label={`${takeVerb(row)} ${change.name}`}
                aria-disabled={!!busy || undefined}
                aria-busy={busy === row.key}
                data-testid="agent-take"
              >
                {takeVerb(row)}
              </button>
            )}
          </div>
        )
      )}
    </li>
  );
}

/** What goes along, comes back, is touched or stays: read first, then one more press. */
function Ask({ effects: e, name, busy, onAgree, onCancel }: { effects: TakeEffects; name: string; busy: boolean; onAgree(): void; onCancel(): void }) {
  const about = useId();
  return (
    <div className="agent-ask small" role="group" aria-label={`What this does beside ${name}`} aria-describedby={about} tabIndex={-1} data-testid="agent-ask">
      {/* Read out with the name: the focus comes to the question, and the buttons are below. */}
      <div id={about}>
        {e.sinceToo && <p>It was changed after the agent added it. That goes too.</p>}
        <Lines title="Goes with it" lines={e.goes} more={e.goesMore} />
        <Lines title="Comes back with it" lines={e.comes} more={e.comesMore} />
        <Lines title="Also touched" lines={e.changes} />
        <Lines title={e.nothing ? "Nothing can be done here" : "Stays as it is"} lines={e.stays} />
      </div>
      <div className="row wrap">
        {!e.nothing && (
          <button type="button" className="small" onClick={onAgree} aria-disabled={busy || undefined} aria-busy={busy} data-testid="agent-agree">
            {e.confirm}
          </button>
        )}
        <button type="button" className="small" onClick={onCancel} data-testid="agent-cancel">
          {e.nothing ? "OK" : "Cancel"}
        </button>
      </div>
    </div>
  );
}

function Lines({ title, lines, more = 0 }: { title: string; lines: string[]; more?: number }) {
  if (!lines.length) return null;
  const [first, rest] = [lines.slice(0, LINES_SHOWN), lines.slice(LINES_SHOWN)];
  const list = (some: string[]) => (
    <ul>
      {some.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
  return (
    <div>
      <strong>{title}</strong>
      {list(first)}
      {rest.length + more > 0 && (
        <details>
          <summary>{rest.length + more} more</summary>
          {list(rest)}
          {more > 0 && <p>And {more} more that are not listed.</p>}
        </details>
      )}
    </div>
  );
}

function PutBackDialog({ words, busy, onClose, onConfirm }: { words: ReturnType<typeof putBackWords>; busy: boolean; onClose(): void; onConfirm(): void }) {
  const about = useId();
  return (
    <Modal title="Put the draft back" onClose={() => !busy && onClose()} testId="put-back-dialog" describedBy={about}>
      <div id={about}>
        {words.about.map((l) => (
          <p key={l}>{l}</p>
        ))}
        {words.also && (
          <p className="warn-note" data-testid="put-back-also">
            <Icon name="warning" size={14} />
            <span>{words.also}</span>
          </p>
        )}
        {words.after.map((l) => (
          <p key={l}>{l}</p>
        ))}
      </div>
      <div className="modal-actions">
        <span className="spacer" />
        <button type="button" data-autofocus onClick={() => !busy && onClose()} aria-disabled={busy || undefined} data-testid="put-back-cancel">
          Cancel
        </button>
        <button type="button" className="danger" onClick={onConfirm} aria-disabled={busy || undefined} aria-busy={busy} data-testid="put-back-confirm">
          Put the draft back
        </button>
      </div>
    </Modal>
  );
}
