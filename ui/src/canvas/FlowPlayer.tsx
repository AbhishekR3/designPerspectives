import { plural } from "../common/plural";
import { useEffect, useRef, useState } from "react";
import { Icon, iconFor } from "../common/icons";
import type { AppState, Diagram, Flow } from "../types";
import { baseName, stepInfo } from "../panels/flowStepInfo";
import { compareWithLabel, variantGroups } from "../../../src/shared/variants";
import { LIVENESS_LABEL, type FlowTesting } from "../testing/flowTesting";
import { HIDDEN_STEPS } from "../../../src/shared/hidingWords";
import { HiddenNote } from "../common/Visibility";

/** Flows menu and, while a flow is open, the step card: Introduction, the steps, Conclusion. */
export function FlowCard({
  state,
  diagram,
  flow,
  flowStep,
  setFlowStep,
  playing,
  setPlaying,
  onOpen,
  onNewFlow,
  onSwitchVariant,
  compareVariant,
  setCompareVariant,
  testing,
}: {
  state: AppState;
  diagram: Diagram | null;
  flow: Flow | undefined;
  flowStep: number | null;
  setFlowStep(n: number | null): void;
  playing: boolean;
  setPlaying(v: boolean): void;
  onOpen(key: string): void;
  onNewFlow(): void;
  /** Open another variant of this flow, at this step (the step is kept). */
  onSwitchVariant(key: string, step: number | null): void;
  /** The label of the variant this one is compared with ("" for none). */
  compareVariant: string;
  setCompareVariant(label: string): void;
  /** System testing mode: shows each step's liveness and a way into its pipeline. */
  testing?: FlowTesting;
}) {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const menuGroups = variantGroups(state.flows);
  /** The person's role leaves steps of this flow out. */
  const stepsHidden = (key: string) => !!state.partial?.flows.includes(key);
  const item = (f: Flow) => (
    <button
      key={f.key}
      role="menuitem"
      className={f.key === flow?.key ? "on" : ""}
      onClick={() => {
        setOpen(false);
        onOpen(f.key);
      }}
      data-testid={`flow-${f.key}`}
    >
      <Icon name="flows" size={13} />{" "}
      <span className="truncate" title={f.title}>
        {f.title}
      </span>{" "}
      {f.variant && <span className="pill">{f.variant}</span>} <span className="muted nowrap">{plural(f.steps.length, "step")}</span>
      {stepsHidden(f.key) && (
        <span className="steps-hidden" role="img" aria-label={HIDDEN_STEPS} data-tip={HIDDEN_STEPS} data-testid={`flow-hidden-${f.key}`}>
          <Icon name="eyeOff" size={12} />
        </span>
      )}
    </button>
  );
  const n = flow?.steps.length ?? 0;
  const phase = !flow ? null : flowStep === null ? "intro" : flowStep >= n ? "end" : "step";
  const step = phase === "step" ? flow!.steps[flowStep!] : null;
  const edge = step ? diagram?.edges.find((e) => e.id === step.relationshipId) : null;
  const info = step ? stepInfo(state, flow!, flowStep!) : null;
  const ioLine = (data: string, file: string) => [data, file && baseName(file)].filter(Boolean).join(" · ");
  const outLine = info ? ioLine(info.output.summary, info.sender.file) : "";
  const inLine = info ? ioLine(info.input === info.output ? "" : info.input.summary, info.receiver.file) : "";
  const nodeOf = (id?: string) => diagram?.nodes.find((x) => x.id === id);
  const [from, to] = step?.response ? [nodeOf(edge?.target), nodeOf(edge?.source)] : [nodeOf(edge?.source), nodeOf(edge?.target)];
  const parentKey = diagram && diagram.breadcrumb.length > 1 ? diagram.breadcrumb[diagram.breadcrumb.length - 2].key : "landscape";
  // The variants of this flow's group, and what this one has that the compared one does not.
  const mine = flow ? (state.flows.find((f) => f.key === flow.key) ?? flow) : undefined;
  const group = mine?.variant && mine.variantOf ? variantGroups(state.flows).groups.find((g) => g.name === mine.variantOf) : undefined;
  const others = group ? group.variants.filter((v) => v.key !== mine?.key) : [];
  const cmp = mine && compareVariant ? compareWithLabel(state.flows, mine, compareVariant) : null;
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const switchTo = (label: string) => {
    const to = group?.variants.find((v) => v.variant === label);
    if (!to || to.key === flow?.key) return;
    setPlaying(false);
    onSwitchVariant(to.key, flowStep === null ? null : Math.min(flowStep, to.steps.length));
    tabs.current[label]?.focus();
  };
  const tabKey = (e: React.KeyboardEvent, i: number) => {
    if (!group) return;
    const last = group.variants.length - 1;
    const next = e.key === "ArrowRight" ? (i === last ? 0 : i + 1) : e.key === "ArrowLeft" ? (i === 0 ? last : i - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (next === null) return;
    e.preventDefault();
    switchTo(group.variants[next].variant);
  };
  const go = (v: number | null) => {
    setPlaying(false);
    setFlowStep(v);
  };

  return (
    <div className="flowbox" ref={ref}>
      <div className="row">
        <button
          className={`float-btn${flow ? " on" : ""}`}
          onClick={() => setOpen(!open)}
          aria-haspopup="menu"
          aria-expanded={open}
          title="Flows: a numbered path of steps through the connections, played one step at a time"
          data-testid="flows-menu"
        >
          <Icon name="flows" size={15} />{" "}
          <span className="flow-name" title={flow ? flow.title : undefined}>
            {flow ? flow.title : "Flows"}
          </span>{" "}
          <Icon name="chevron" size={13} />
        </button>
        {flow && (
          <button
            className={`float-btn icon${playing ? " on" : ""}`}
            onClick={() => {
              if (!playing && (flowStep === null || flowStep >= n - 1)) setFlowStep(null);
              setPlaying(!playing);
            }}
            disabled={!n || !!testing}
            title={testing ? "A flow does not play by itself while testing: it follows the calls that are paused" : playing ? "Pause" : "Play the flow"}
            aria-label={playing ? "Pause" : "Play the flow"}
            data-testid="play"
          >
            <Icon name={playing ? "pause" : "play"} size={14} />
          </button>
        )}
        {open && (
          <div className="pop-menu wide" role="menu" data-testid="flow-list">
            {state.flows.length === 0 && <div className="empty-note pad">No flows yet.</div>}
            {menuGroups.groups.map((g) => (
              <div key={g.name} role="group" aria-label={g.name} data-testid={`flow-group-${g.name}`}>
                <div className="menu-heading muted small" title={g.name}>
                  {g.name}
                </div>
                {g.variants.map(item)}
              </div>
            ))}
            {menuGroups.ungrouped.map(item)}
            {!state.readOnly && (
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onNewFlow();
                }}
                data-testid="new-flow"
              >
                <Icon name="plus" size={13} /> New flow
              </button>
            )}
          </div>
        )}
      </div>
      {flow && (
        <div className="flow-card float" data-testid="player">
          <div className="flow-card-head">
            <span className="muted small">
              <Icon name="eye" size={13} /> View
            </span>
            <select
              value={flowStep === null ? "intro" : flowStep >= n ? "end" : String(flowStep)}
              onChange={(e) => go(e.target.value === "intro" ? null : e.target.value === "end" ? n : Number(e.target.value))}
              data-testid="step-counter"
              aria-label="Step"
            >
              <option value="intro">Introduction</option>
              {flow.steps.map((_, i) => (
                <option key={i} value={i}>
                  Step {i + 1} of {n}
                  {cmp?.onlyA.includes(i) ? " (only in this variant)" : ""}
                </option>
              ))}
              <option value="end">Conclusion</option>
            </select>
            <button className="ghost icon" onClick={() => onOpen(parentKey)} title="Close the flow" aria-label="Close the flow">
              <Icon name="close" size={14} />
            </button>
          </div>
          {group && group.variants.length > 0 && (
            <div className="variant-tabs" role="tablist" aria-label={`Variants of ${group.name}`} data-testid="variant-tabs">
              {group.variants.map((v, i) => (
                <button
                  key={v.key}
                  ref={(el) => void (tabs.current[v.variant] = el)}
                  role="tab"
                  aria-selected={v.key === flow.key}
                  tabIndex={v.key === flow.key ? 0 : -1}
                  className={v.key === flow.key ? "on" : ""}
                  onClick={() => switchTo(v.variant)}
                  onKeyDown={(e) => tabKey(e, i)}
                  data-testid={`variant-tab-${v.variant}`}
                >
                  {v.variant}
                </button>
              ))}
            </div>
          )}
          {others.length > 0 && (
            <label className="field inline variant-compare small">
              <span>Compare with</span>
              <select value={cmp ? compareVariant : ""} onChange={(e) => setCompareVariant(e.target.value)} data-testid="variant-compare">
                <option value="">Nothing</option>
                {others.map((v) => (
                  <option key={v.key} value={v.variant}>
                    Variant {v.variant}
                  </option>
                ))}
              </select>
            </label>
          )}
          {cmp && (
            <div className="variant-diff small" data-testid="variant-diff">
              <div className="muted" data-testid="variant-other-count">
                Variant {cmp.other.variant} has {plural(cmp.onlyB.length, "step")} this one does not
              </div>
              {cmp.onlyA.length > 0 && (
                <ul>
                  {cmp.onlyA.map((i) => (
                    <li key={i} data-testid={`variant-only-${i + 1}`}>
                      <button className="link" onClick={() => go(i)}>
                        Step {i + 1}
                      </button>{" "}
                      <span className="pill">Only in this variant</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flow-card-nav">
            <button className="ghost" onClick={() => go(null)} title="Back to the introduction">
              <Icon name="restart" size={13} /> Restart
            </button>
            <button onClick={() => go(flowStep === null ? null : flowStep === 0 ? null : flowStep - 1)} disabled={flowStep === null} title="Go back one step" data-testid="step-prev">
              <Icon name="back" size={13} /> Back
            </button>
            <button onClick={() => go(flowStep === null ? 0 : Math.min(n, flowStep + 1))} disabled={phase === "end" || !n} title="Go to the next step" data-testid="step-next">
              Next <Icon name="forward" size={13} />
            </button>
          </div>
          {stepsHidden(flow.key) && <HiddenNote words={HIDDEN_STEPS} testId="player-hidden-steps" />}
          <div className={`flow-step ${phase}`}>
            {phase === "intro" && (
              <>
                <div className="flow-step-title">Introduction</div>
                <span className="pill intro">? Introduction</span>
                <p className="small">{flow.description || (n === 0 ? "This flow has no steps yet." : `${plural(n, "step")}. Press Next to walk through ${n === 1 ? "it" : "them"}.`)}</p>
              </>
            )}
            {phase === "step" && step && (
              <>
                <div className="flow-step-title">
                  {flowStep! + 1}. {step.description || edge?.description || "Step"}
                </div>
                <div className="row between">
                  <span className="pill msg">{step.response ? "← Response" : "→ Message"}</span>
                  {testing && (
                    <span className={`live-word ${testing.liveness(step)}`} data-testid="player-live">
                      {LIVENESS_LABEL[testing.liveness(step)]}
                    </span>
                  )}
                  <button className="ghost small" onClick={() => setDetails(!details)}>
                    Details <Icon name="chevron" size={11} className={details ? "flip" : ""} />
                  </button>
                </div>
                {details && (
                  <div className="flow-route small">
                    {from && (
                      <span>
                        <Icon name={iconFor(from.kind, from.archType)} size={12} /> {from.name}
                      </span>
                    )}
                    <span className="muted">To</span>
                    {to && (
                      <span>
                        <Icon name={iconFor(to.kind, to.archType)} size={12} /> {to.name}
                      </span>
                    )}
                    {!edge && <span className="muted">This step's relationship is not drawn on this diagram.</span>}
                  </div>
                )}
                {testing && (state.relationships.find((r) => r.id === step.relationshipId)?.stages.length ?? 0) > 0 && (
                  <button className="small" onClick={() => onOpen(`connector-${step.relationshipId}`)} data-testid="player-into-pipeline">
                    Step into pipeline
                  </button>
                )}
                {details && (outLine || inLine) && (
                  <div className="flow-io small" data-testid="player-io">
                    {outLine && (
                      <div title="What leaves the sender">
                        <span className="muted">Out</span> {outLine}
                      </div>
                    )}
                    {inLine && (
                      <div title="What reaches the receiver">
                        <span className="muted">In</span> {inLine}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {phase === "end" && (
              <>
                <div className="flow-step-title">Conclusion</div>
                <span className="pill end">⚑ Conclusion</span>
                <p className="small muted">{stepsHidden(flow.key) ? "The steps you can see are" : n === 1 ? "The one step is" : `All ${n} steps are`} shown on the diagram.</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
