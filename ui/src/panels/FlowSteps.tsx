import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, madeIn } from "../api";
import { Fields, TextField } from "./formParts";
import type { AppState, Flow, FlowStep } from "../types";
import { trimNewlines } from "../../../src/shared/text";
import { sampleProblem } from "../../../src/shared/samples";
import { HIDDEN_STEPS } from "../../../src/shared/hidingWords";
import { HiddenNote } from "../common/Visibility";
import { EmptyNote } from "../common/Empty";
import { stepEnds, stepInfo, stepSummaryLine } from "./flowStepInfo";
import {
  addedWords,
  carryRows,
  gapAt,
  inserted,
  moved,
  movedWords,
  placeAfterDrop,
  placeByShown,
  placeName,
  removed,
  shownAfterInsert,
  shownAfterMove,
  shownAfterRemove,
  type StepRow,
} from "./flowStepsEdit";
import { pendingSteps, saveSteps, watchSteps } from "../common/flowSaves";
import { LIVENESS_LABEL, type FlowTesting } from "../testing/flowTesting";
import { Icon } from "../common/icons";

/** The controls of a step that take the focus back after the list changed. */
type Control = "grip" | "up" | "down" | "link";

let made = 0;
const newKey = () => `step-${++made}`;

/** How near the top or the bottom of the panel a dragged step makes it scroll, in pixels. */
const SCROLL_EDGE = 48;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** The steps of a flow as an ordered list: one button adds a step anywhere, and each step is folded to its title and text until it is pressed. */
export function FlowSteps({
  flow,
  state,
  mutate,
  flowStep,
  setFlowStep,
  onOpenDiagram,
  testing,
}: {
  flow: Flow;
  state: AppState;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  flowStep: number | null;
  setFlowStep(n: number | null): void;
  onOpenDiagram?(key: string): void;
  testing?: FlowTesting;
}) {
  const editable = !state.readOnly && !testing;
  const id = `${state.model.ref} ${flow.key}`;
  const [, setTick] = useState(0);
  useEffect(() => watchSteps(() => setTick((n) => n + 1)), []);
  // The rows drawn last: the keys of a list that comes from the server are carried over from them.
  const drawn = useRef<StepRow[]>([]);
  const rows = pendingSteps(id) ?? carryRows(drawn.current, flow.steps, newKey);
  drawn.current = rows;
  /** The newest list, also between a change and the next drawing. */
  const latest = () => pendingSteps(id) ?? drawn.current;
  const shown = useRef(flowStep);
  shown.current = flowStep;
  const show = (n: number | null) => {
    if (n === shown.current) return;
    shown.current = n;
    setFlowStep(n);
  };

  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  /** What gets the focus after the next drawing: a control of a step, or a part of the form that adds one. */
  const focusAsk = useRef<{ key: string; control: Control } | "add" | "filter" | null>(null);
  /** After a refused save: the shown step is followed to where it is in the list of the model. */
  const follow = useRef<string | null>(null);
  useLayoutEffect(() => {
    const ask = focusAsk.current;
    if (ask) {
      focusAsk.current = null;
      if (ask === "add") addButton.current?.focus();
      else if (ask === "filter") root.current?.querySelector<HTMLElement>('[data-testid="step-filter"]')?.focus();
      else {
        const row = root.current?.querySelector(`[data-step-key="${ask.key}"]`);
        const at = row?.querySelector<HTMLButtonElement>(`[data-step-control="${ask.control}"]`);
        (at?.disabled ? row?.querySelector<HTMLButtonElement>('[data-step-control="grip"]') : at)?.focus();
      }
    }
    if (follow.current && !pendingSteps(id)) {
      const i = rows.findIndex((r) => r.key === follow.current);
      follow.current = null;
      if (i >= 0) show(i);
    }
  });

  // Counted, so that the same words twice in a row are a new node, which is read out again.
  const [said, setWords] = useState({ words: "", n: 0 });
  const setSaid = (words: string) => setWords((s) => ({ words, n: s.n + 1 }));
  const save = (next: StepRow[]) => {
    const at = madeIn(state.model.ref);
    const steps = next.map(({ step: s }) => ({ relationshipId: s.relationshipId, description: s.description, response: s.response, example: s.example ?? "", format: s.format ?? "" }));
    return saveSteps(mutate, id, next, () => api.updateFlow(flow.key, { steps }, at)).then((ok) => {
      if (!ok && shown.current !== null) follow.current = latest()[shown.current]?.key ?? null;
      return ok;
    });
  };
  /** A field of a step saves when it is left: before the list changes under it, so that its text is part of the list that is sent. */
  const leaveField = () => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && list.current?.contains(at) && at.matches('input[type="text"], textarea')) at.blur();
  };
  const setStep = (key: string, patch: Partial<FlowStep>) => {
    const now = latest();
    // The step is gone: the field offers its text to copy.
    if (!now.some((r) => r.key === key)) return Promise.resolve(false);
    return save(now.map((r) => (r.key === key ? { ...r, step: { ...r.step, ...patch } } : r)));
  };
  const moveTo = (key: string, place: (from: number) => number, control: Control) => {
    leaveField();
    const now = latest();
    const from = now.findIndex((r) => r.key === key);
    const to = Math.max(0, Math.min(now.length - 1, place(from)));
    if (from < 0 || to === from) return;
    focusAsk.current = { key, control };
    setSaid(movedWords(to, now.length));
    show(shownAfterMove(shown.current, from, to, now.length));
    void save(moved(now, from, to));
  };
  const remove = (key: string) => {
    leaveField();
    const now = latest();
    const at = now.findIndex((r) => r.key === key);
    if (at < 0) return;
    const next = removed(now, at);
    const near = next[Math.min(at, next.length - 1)];
    focusAsk.current = near ? { key: near.key, control: "link" } : "add";
    show(shownAfterRemove(shown.current, at, now.length));
    void save(next);
  };

  // A step is folded until it is pressed. The one that was added last is open by itself, until the next one is added.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [fresh, setFresh] = useState<string | null>(null);
  const isOpen = (key: string) => opened.has(key) || fresh === key;
  const setOpen = (key: string, on: boolean) => {
    setOpened((s) => {
      if (s.has(key) === on) return s;
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
    if (!on) setFresh((f) => (f === key ? null : f));
  };
  /** A press on a step shows it on the diagram, and opens or folds it. One with a text that was not taken stays open: the reason is in it. */
  const press = (key: string, at: number, row: Element | null) => {
    setOpen(key, !isOpen(key) || !!row?.querySelector('[aria-invalid="true"]'));
    setPlace(undefined);
    setFlowStep(at);
  };

  // The form that adds a step, below the one button for it. A flow with no steps starts with it.
  const [adding, setAdding] = useState(flow.steps.length === 0);
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState("");
  /** Where the new step goes: after the step with this key, before the first (null), or where `placeByShown` says (undefined: nobody chose). */
  const [place, setPlace] = useState<string | null | undefined>(undefined);
  const placeIn = (list: StepRow[]): number => {
    if (place === null) return 0;
    const after = place === undefined ? -1 : list.findIndex((r) => r.key === place);
    return after < 0 ? placeByShown(shown.current, list.length) : after + 1;
  };
  const names = useMemo(() => new Map(state.elements.map((e) => [e.id, e.name])), [state.elements]);
  /** The relationship in words; a reply names its ends in the direction it travels. */
  const relLabel = (relId: string, response = false) => {
    const r = state.relationships.find((x) => x.id === relId);
    if (!r) return relId;
    const { senderId, receiverId } = stepEnds(r, response);
    return `${names.get(senderId)} → ${names.get(receiverId)}: ${r.description}`;
  };
  const options = state.relationships
    .map((r) => ({ id: r.id, label: relLabel(r.id) }))
    .filter((o) => o.label.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.label.localeCompare(b.label));
  // The picked relationship, only while the filter still shows it: what is added is what is seen.
  const chosen = options.some((o) => o.id === pick) ? pick : "";

  const openForm = () => {
    focusAsk.current = "filter";
    setPlace(undefined);
    setAdding(true);
  };
  const closeForm = () => {
    focusAsk.current = "add";
    setFilter("");
    setPick("");
    setAdding(false);
  };
  const add = () => {
    if (!chosen) return;
    leaveField();
    const now = latest();
    const at = placeIn(now);
    const row = { key: newKey(), step: { relationshipId: chosen, description: "", response: false } as FlowStep };
    // "Add step" is disabled until the next pick, and would drop the keyboard: it goes to the list, for the next one.
    root.current?.querySelector<HTMLElement>('[data-testid="step-select"]')?.focus();
    setPick("");
    setFresh(row.key);
    setPlace(row.key); // the next one goes after this one
    setSaid(addedWords(at, now.length + 1));
    show(shownAfterInsert(shown.current, at, now.length));
    void save(inserted(now, at, row));
  };
  const formId = useId();
  const addForm = (
    <div
      className="add-step"
      id={formId}
      role="group"
      aria-label="Add a step"
      data-testid="step-form"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // The key closes the form and does nothing else.
        e.preventDefault();
        e.stopPropagation();
        closeForm();
      }}
    >
      <input placeholder="Filter relationships…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter relationships" data-testid="step-filter" />
      <select value={chosen} onChange={(e) => setPick(e.target.value)} size={6} aria-label="Relationship of the new step" data-testid="step-select">
        {/* Nothing is picked yet. Without it the browser shows the first relationship as picked, and a press on that one changes nothing. */}
        <option value="" hidden />
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {rows.length > 0 && (
        <label className="field">
          <span>Place</span>
          <select value={placeIn(rows) === 0 ? "" : rows[placeIn(rows) - 1]!.key} onChange={(e) => setPlace(e.target.value || null)} data-testid="step-place">
            {[null, ...rows].map((r, at) => (
              <option key={r?.key ?? ""} value={r?.key ?? ""}>
                {placeName(at, rows.length, r ? relLabel(r.step.relationshipId, r.step.response) : "")}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="row">
        <button disabled={!chosen} data-testid="add-step" onClick={add}>
          Add step
        </button>
        <button className="ghost" onClick={closeForm}>
          Close
        </button>
      </div>
    </div>
  );

  // Dragging a step by its grip: pointer events, so that it also works by touch and the panel can scroll under it.
  const [drag, setDrag] = useState<{ key: string; gap: number } | null>(null);
  const held = useRef<{ key: string; pointer: number; startY: number; y: number; gap: number; active: boolean; frame: number } | null>(null);
  const stopDrag = () => {
    if (held.current) cancelAnimationFrame(held.current.frame);
    held.current = null;
    setDrag(null);
  };
  useEffect(() => () => void (held.current && cancelAnimationFrame(held.current.frame)), []);
  const aim = () => {
    const h = held.current;
    if (!h || !list.current) return;
    h.gap = gapAt(
      Array.from(list.current.children, (li) => {
        const r = li.getBoundingClientRect();
        return r.top + r.height / 2;
      }),
      h.y,
    );
    setDrag((d) => (d && d.key === h.key && d.gap === h.gap ? d : { key: h.key, gap: h.gap }));
  };
  const scroll = () => {
    const h = held.current;
    const box = list.current && scrollerOf(list.current);
    if (h && box) {
      const r = box.getBoundingClientRect();
      const over = h.y < r.top + SCROLL_EDGE ? h.y - r.top - SCROLL_EDGE : h.y > r.bottom - SCROLL_EDGE ? h.y - r.bottom + SCROLL_EDGE : 0;
      if (over) {
        box.scrollTop += Math.max(-20, Math.min(20, over / 3));
        aim();
      }
    }
    if (h) h.frame = requestAnimationFrame(scroll);
  };
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stopDrag();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  const gripHandlers = (key: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text gets marked
      e.currentTarget.focus(); // a field that is being edited is left, and saves
      e.currentTarget.setPointerCapture(e.pointerId);
      held.current = { key, pointer: e.pointerId, startY: e.clientY, y: e.clientY, gap: 0, active: false, frame: 0 };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const h = held.current;
      if (!h || h.pointer !== e.pointerId) return;
      h.y = e.clientY;
      if (!h.active) {
        if (Math.abs(h.y - h.startY) < 4) return;
        h.active = true;
        h.frame = requestAnimationFrame(scroll);
      }
      aim();
    },
    onPointerUp: () => {
      const h = held.current;
      stopDrag();
      if (h?.active) moveTo(h.key, (from) => placeAfterDrop(from, h.gap), "grip");
    },
    onPointerCancel: stopDrag,
    onLostPointerCapture: stopDrag,
  });

  const summaries = useMemo(
    () =>
      rows.map((_, i) => {
        const si = stepInfo(state, { steps: rows.map((r) => r.step) }, i);
        return si ? stepSummaryLine(si) : "";
      }),
    [state, rows],
  );

  return (
    <div className="flow-steps-box" ref={root}>
      <div className="steps-title">
        <h4>
          Steps <span className="count">{rows.length}</span>
        </h4>
        {editable && (
          <button
            className="ghost small"
            ref={addButton}
            onClick={adding ? closeForm : openForm}
            aria-expanded={adding}
            aria-controls={adding ? formId : undefined}
            title="Add a step after the one that is shown, or anywhere else"
            data-testid="step-add-open"
          >
            <Icon name="plus" size={12} /> Add a step
          </button>
        )}
      </div>
      {state.partial?.flows.includes(flow.key) && <HiddenNote words={HIDDEN_STEPS} testId="flow-hidden-steps" />}
      {rows.length === 0 && <EmptyNote testId="flow-no-steps">No steps yet.{editable && adding && " Add the first one below."}</EmptyNote>}
      {editable && adding && addForm}
      {editable && (
        <div className="visually-hidden" aria-live="polite" data-testid="step-moved">
          <span key={said.n}>{said.words}</span>
        </div>
      )}
      <ol className="steps" role="list" data-testid="flow-steps" ref={list}>
        {rows.map(({ key, step: s }, i) => (
          <li
            key={key}
            data-step-key={key}
            data-part={`step:${i}`}
            className={[flowStep === i && "current", drag?.gap === i && "drop-before", drag?.gap === rows.length && i === rows.length - 1 && "drop-after", drag?.key === key && "dragged"]
              .filter(Boolean)
              .join(" ")}
          >
            <div
              className="step-head"
              onKeyDown={(e) => {
                if (!editable || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                e.stopPropagation();
                const d = e.key === "ArrowUp" ? -1 : 1;
                const at = (e.target as HTMLElement).dataset.stepControl as Control | undefined;
                if (!e.repeat) moveTo(key, (from) => from + d, at ?? "grip");
              }}
            >
              {editable && (
                <button
                  className="icon step-grip"
                  aria-label={`Move step ${i + 1}`}
                  title="Drag to move this step, or press Alt+Up or Alt+Down"
                  data-step-control="grip"
                  data-testid={`step-grip-${i}`}
                  {...gripHandlers(key)}
                >
                  <Icon name="grip" size={14} />
                </button>
              )}
              <span className="step-no" aria-hidden="true">
                {i + 1}.
              </span>
              <div className="step-what">
                {s.response && (
                  <span className="step-reply" data-testid={`step-reply-${i}`}>
                    <Icon name="back" size={13} /> Reply
                  </span>
                )}
                <button
                  className="link"
                  onClick={(e) => press(key, i, e.currentTarget.closest("li"))}
                  aria-expanded={isOpen(key)}
                  aria-controls={`${formId}-${key}`}
                  aria-current={flowStep === i ? "step" : undefined}
                  title={isOpen(key) ? "Show this step and fold it" : "Show this step and open it"}
                  data-step-control="link"
                  data-unfold
                >
                  <span aria-hidden="true">{isOpen(key) ? "▾" : "▸"}</span> {relLabel(s.relationshipId, s.response)}
                </button>
                {!isOpen(key) && s.description && (
                  <div className="step-text small" data-testid={`step-text-${i}`}>
                    {s.description}
                  </div>
                )}
              </div>
              {testing && (
                <span className="step-testing">
                  <span className={`live-word ${testing.liveness(s)}`} data-testid={`step-live-${i}`}>
                    {LIVENESS_LABEL[testing.liveness(s)]}
                  </span>
                  {s.order && (
                    <button
                      className={`step-bp${testing.hasBreakpoint(s) ? " on" : ""}`}
                      onClick={() => testing.toggleBreakpoint(s)}
                      aria-pressed={testing.hasBreakpoint(s)}
                      aria-label={`Breakpoint on step ${i + 1}`}
                      title="Pause the call of this step"
                      data-testid={`step-bp-${i}`}
                    >
                      <span className="bp-dot" />
                    </button>
                  )}
                  {onOpenDiagram && (state.relationships.find((r) => r.id === s.relationshipId)?.stages.length ?? 0) > 0 && (
                    <button className="link small" onClick={() => onOpenDiagram(`connector-${s.relationshipId}`)} data-testid={`step-into-${i}`}>
                      Step into pipeline
                    </button>
                  )}
                </span>
              )}
              {editable && (
                <span className="step-tools">
                  <button className="icon" disabled={i === 0} onClick={() => moveTo(key, (from) => from - 1, "up")} aria-label={`Move up, step ${i + 1}`} title="Move up" data-step-control="up">
                    ↑
                  </button>
                  <button
                    className="icon"
                    disabled={i === rows.length - 1}
                    onClick={() => moveTo(key, (from) => from + 1, "down")}
                    aria-label={`Move down, step ${i + 1}`}
                    title="Move down"
                    data-step-control="down"
                  >
                    ↓
                  </button>
                  <button className="icon" onClick={() => remove(key)} aria-label={`Remove step ${i + 1}`} title="Remove step">
                    ×
                  </button>
                </span>
              )}
            </div>
            {/* What is folded stays here, so that a text being typed is kept. */}
            <div className="step-body" id={`${formId}-${key}`} hidden={!isOpen(key)} onFocus={() => setOpen(key, true)}>
              {summaries[i] && (
                <div className="step-summary muted small" data-testid={`step-summary-${i}`}>
                  {summaries[i]}
                </div>
              )}
              <Fields loose>
                <TextField label="Step text" value={s.description} placeholder="(uses the relationship's description)" onCommit={(v) => setStep(key, { description: v })} part="description" />
                <TextField label="Data format" value={s.format ?? ""} placeholder="e.g. JSON, SQL, event" onCommit={(v) => setStep(key, { format: v })} part="format" />
                <TextField
                  label="Example data sent / returned"
                  value={s.example ?? ""}
                  multiline
                  rows={4}
                  placeholder='e.g. {"username": "alice"}'
                  onCommit={(v) => setStep(key, { example: v })}
                  check={(v) => sampleProblem(v, s.example ?? "", `step ${i + 1}`, trimNewlines)}
                  testId={`step-example-${i}`}
                  part="example"
                />
                <label className="check small">
                  <input type="checkbox" checked={s.response} onChange={(e) => void setStep(key, { response: e.target.checked })} /> Reply (travels back)
                </label>
              </Fields>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
