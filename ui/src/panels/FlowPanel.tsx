import { useMemo, useState } from "react";
import { api } from "../api";
import { Fields, Modal, Section, TextField } from "./formParts";
import type { AppState, Flow, FlowStep } from "../types";
import { confirmDialog } from "../common/dialogs";
import { KIND_LABEL, VARIANT_GROUP_MAX, VARIANT_LABEL_MAX, type NodeKind } from "../types";
import { SamplePayload } from "../inspect/SamplePayload";
import { accessWords } from "../../../src/shared/dataAccess";
import { trimNewlines } from "../../../src/shared/text";
import { sampleProblem } from "../../../src/shared/samples";
import { stepInfo, stepSummaryLine, type StepEnd, type StepInfo } from "./flowStepInfo";
import { LIVENESS_LABEL, type FlowTesting } from "../testing/flowTesting";
import { HIDDEN_STEPS } from "../../../src/shared/hidingWords";
import { HiddenNote } from "../common/Visibility";
import { EmptyNote } from "../common/Empty";

export function FlowPanel({
  flow,
  state,
  mutate,
  onDeleted,
  flowStep,
  setFlowStep,
  onBacktrack,
  onOpenDiagram,
  testing,
}: {
  flow: Flow;
  state: AppState;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  onDeleted(): void;
  flowStep: number | null;
  setFlowStep(n: number | null): void;
  onBacktrack?(q: { flow: string; step: number }): void;
  /** Open a diagram (the code diagram of an end of the step). */
  onOpenDiagram?(key: string): void;
  /** System testing mode: each step's liveness, its breakpoint, and a way into its pipeline. */
  testing?: FlowTesting;
}) {
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState("");
  const names = useMemo(() => new Map(state.elements.map((e) => [e.id, e.name])), [state.elements]);
  const relLabel = (id: string) => {
    const r = state.relationships.find((x) => x.id === id);
    if (!r) return id;
    return `${names.get(r.sourceId)} → ${names.get(r.destinationId)}: ${r.description}`;
  };
  const options = state.relationships
    .map((r) => ({ id: r.id, label: relLabel(r.id) }))
    .filter((o) => o.label.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => a.label.localeCompare(b.label));
  // The picked relationship, only while the filter still shows it: what is added is what is seen.
  const chosen = options.some((o) => o.id === pick) ? pick : "";

  const saveSteps = (steps: FlowStep[]) =>
    mutate(() =>
      api.updateFlow(flow.key, {
        steps: steps.map((s) => ({ relationshipId: s.relationshipId, description: s.description, response: s.response, example: s.example ?? "", format: s.format ?? "" })),
      }),
    );
  const setStep = (i: number, patch: Partial<FlowStep>) => saveSteps(flow.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: number) => {
    const s = [...flow.steps];
    const [x] = s.splice(i, 1);
    s.splice(i + d, 0, x);
    return saveSteps(s);
  };

  const summaries = useMemo(
    () =>
      flow.steps.map((_, i) => {
        const si = stepInfo(state, flow, i);
        return si ? stepSummaryLine(si) : "";
      }),
    [state, flow],
  );
  const info = flowStep !== null ? stepInfo(state, flow, flowStep) : null;
  return (
    <div className="panel-body" data-testid="flow-panel" tabIndex={-1}>
      {info && <StepView info={info} flow={flow} readOnly={state.readOnly} onBacktrack={onBacktrack} onOpenDiagram={onOpenDiagram} />}
      <div className="panel-kind">Flow</div>
      <Fields loose>
        <TextField label="Name" value={flow.title} onCommit={(v) => mutate(() => api.updateFlow(flow.key, { title: v }))} />
        <TextField label="Description" value={flow.description} multiline onCommit={(v) => mutate(() => api.updateFlow(flow.key, { description: v }))} />
      </Fields>
      {!state.readOnly && !testing && <VariantSection key={flow.key} flow={flow} mutate={mutate} onOpenDiagram={onOpenDiagram} />}
      {(state.readOnly || testing) && flow.variant && flow.variantOf && (
        <p className="small" data-testid="flow-variant-readonly">
          Variant {flow.variant} of {flow.variantOf}
        </p>
      )}
      {flow.warnings.length > 0 && (
        <div className="warning">
          <strong>May not open in Structurizr:</strong>
          <ul>
            {flow.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <h4>
        Steps <span className="count">{flow.steps.length}</span>
      </h4>
      {state.partial?.flows.includes(flow.key) && <HiddenNote words={HIDDEN_STEPS} testId="flow-hidden-steps" />}
      {flow.steps.length === 0 && <EmptyNote testId="flow-no-steps">No steps yet.{!state.readOnly && " Add the first one below."}</EmptyNote>}
      <ol className="steps" data-testid="flow-steps">
        {flow.steps.map((s, i) => (
          <li key={`${i}-${s.relationshipId}`} className={flowStep === i ? "current" : ""}>
            <div className="step-head">
              <button className="link" onClick={() => setFlowStep(i)} title="Show this step">
                {relLabel(s.relationshipId)}
              </button>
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
              {!state.readOnly && (
                <span className="step-tools">
                  <button className="icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" title="Move up">
                    ↑
                  </button>
                  <button className="icon" disabled={i === flow.steps.length - 1} onClick={() => move(i, 1)} aria-label="Move down" title="Move down">
                    ↓
                  </button>
                  <button className="icon" onClick={() => saveSteps(flow.steps.filter((_, j) => j !== i))} aria-label="Remove step" title="Remove step">
                    ×
                  </button>
                </span>
              )}
            </div>
            {summaries[i] && (
              <div className="step-summary muted small" data-testid={`step-summary-${i}`}>
                {summaries[i]}
              </div>
            )}
            <Fields loose>
              <TextField label="Step text" value={s.description} placeholder="(uses the relationship's description)" onCommit={(v) => setStep(i, { description: v })} />
              <TextField label="Data format" value={s.format ?? ""} placeholder="e.g. JSON, SQL, event" onCommit={(v) => setStep(i, { format: v })} />
              <TextField
                label="Example data sent / returned"
                value={s.example ?? ""}
                multiline
                rows={4}
                placeholder='e.g. {"username": "alice"}'
                onCommit={(v) => setStep(i, { example: v })}
                check={(v) => sampleProblem(v, s.example ?? "", `step ${i + 1}`, trimNewlines)}
                testId={`step-example-${i}`}
              />
              <label className="check small">
                <input type="checkbox" checked={s.response} onChange={(e) => setStep(i, { response: e.target.checked })} /> Response (travels back)
              </label>
            </Fields>
          </li>
        ))}
      </ol>
      {!state.readOnly && (
        <div className="add-step">
          <h4>Add a step</h4>
          <input placeholder="Filter relationships…" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="step-filter" />
          <select value={chosen} onChange={(e) => setPick(e.target.value)} size={6} aria-label="Relationship of the new step" data-testid="step-select">
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <button
            disabled={!chosen}
            data-testid="add-step"
            onClick={() => {
              saveSteps([...flow.steps, { relationshipId: chosen, description: "", response: false }]);
              setPick("");
            }}
          >
            Add step
          </button>
        </div>
      )}
      {!state.readOnly && (
        <div className="panel-actions">
          <button
            className="danger"
            onClick={() => {
              void confirmDialog({ title: `Delete the flow "${flow.title}"?`, confirmLabel: "Delete", danger: true }).then(
                (yes) => yes && mutate(() => api.deleteFlow(flow.key)).then((ok) => ok && onDeleted()),
              );
            }}
          >
            Delete flow
          </button>
        </div>
      )}
    </div>
  );
}

/** An end of a step: its symbol, or what it is in the C4 model. */
const kindLabel = (kind: string) => KIND_LABEL[kind as NodeKind] ?? (kind ? kind[0].toUpperCase() + kind.slice(1) : "");

/** The current step: who sends and receives, the data going out and coming in, the files at the two ends and the details of the connection. */
function StepView({
  info,
  flow,
  readOnly,
  onBacktrack,
  onOpenDiagram,
}: {
  info: StepInfo;
  flow: Flow;
  readOnly: boolean;
  onBacktrack?(q: { flow: string; step: number }): void;
  onOpenDiagram?(key: string): void;
}) {
  const { sender, receiver, output, input } = info;
  const inputDiffers = input !== output;
  const details: [string, React.ReactNode][] = [];
  const ends = [sender, receiver].filter((e) => e.kind || e.technology);
  if (ends.length) {
    details.push([
      "Ends",
      <>
        {ends.map((e, i) => (
          <span key={e.id}>
            {i > 0 && "; "}
            {e.name}: {[kindLabel(e.kind), e.technology].filter(Boolean).join(", ")}
          </span>
        ))}
      </>,
    ]);
  }
  if (info.technologies.length) details.push(["Carried by", info.technologies.join(", ")]);
  if (info.endpoints.length) details.push(["Endpoints", info.endpoints.join("; ")]);
  if (info.dataAccess.length) {
    details.push(["Data", info.dataAccess.map((a) => `${accessWords(a.ops, a.legacy)} ${a.asset}${a.owner ? ` of ${a.owner}` : ""}`).join("; ")]);
  }
  if (info.stages.count) details.push(["Stages", `${info.stages.count}: ${info.stages.names.join(" → ")}`]);
  if (info.sensitive.length) details.push(["Sensitive", info.sensitive.map((x) => `${x.item} (${x.level})`).join("; ")]);
  if (info.notes) details.push(["Notes", info.notes]);

  const fileLine = (verb: string, end: StepEnd) => (
    <li>
      {verb} <strong>{end.name}</strong> {verb === "Leaves" ? "from" : "in"} {end.file ? <code>{end.file}</code> : <span className="muted">file not set</span>}
      {end.codeKey && onOpenDiagram && (
        <>
          {" "}
          <button className="link" onClick={() => onOpenDiagram(end.codeKey!)} title={`Open the code diagram of ${end.name}`} data-testid="step-open-code">
            Open code
          </button>
        </>
      )}
    </li>
  );

  return (
    <div className="step-data" data-testid="step-data">
      <div className="panel-kind">
        Step {info.number} of {info.total} · {info.response ? "response" : "request"}
      </div>
      <div>
        <strong>{sender.name}</strong> → <strong>{receiver.name}</strong>
      </div>
      <p>{info.text}</p>
      <div className="step-io">
        <div className="step-io-col" data-testid="step-output">
          <div className="step-io-title">Output</div>
          <div className="muted small">
            {info.response ? "Sent back by" : "Sent by"} {sender.name}
            {output.format && <> · {output.format}</>}
          </div>
          {output.example ? <SamplePayload text={output.example} testId="step-example" /> : <EmptyNote>No example data for this step.{!readOnly && " Add one under the step below."}</EmptyNote>}
          {info.cameIn && (
            <div className="small step-chain">
              Came in at step {info.cameIn.step}
              {info.cameIn.summary && <>: {info.cameIn.summary}</>}
            </div>
          )}
        </div>
        <div className="step-io-col" data-testid="step-input">
          <div className="step-io-title">Input</div>
          <div className="muted small">
            Received by {receiver.name}
            {input.format && <> · {input.format}</>}
          </div>
          {inputDiffers && input.example ? (
            <SamplePayload text={input.example} previous={output.example} testId="step-input-example" />
          ) : (
            <EmptyNote>{inputDiffers ? `No sample of what ${receiver.name} gets.` : output.example ? "Arrives as sent." : "Nothing recorded."}</EmptyNote>
          )}
          {info.goesOn && (
            <div className="small step-chain">
              Goes on in step {info.goesOn.step}
              {info.goesOn.summary && <>: {info.goesOn.summary}</>}
            </div>
          )}
        </div>
      </div>
      <div className="step-files" data-testid="step-files">
        <div className="step-io-title">Files</div>
        <ul>
          {fileLine("Leaves", sender)}
          {fileLine("Arrives at", receiver)}
        </ul>
        {info.response && <div className="muted small">A response travels back, so it leaves where the request arrived.</div>}
        {(!sender.file || !receiver.file) && <div className="muted small">Set the files on the relationship, under Files at the ends.</div>}
      </div>
      {details.length > 0 && (
        <dl className="step-details" data-testid="step-details">
          {details.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {onBacktrack && (
        <button onClick={() => onBacktrack({ flow: flow.key, step: info.number })} data-testid="flow-backtrack">
          Backtrack from this step
        </button>
      )}
    </div>
  );
}

/** The flow's variant label and group (both or neither), and "Make a variant": a copy of this flow as another variant of its group. */
function VariantSection({ flow, mutate, onOpenDiagram }: { flow: Flow; mutate(fn: () => Promise<unknown>): Promise<boolean>; onOpenDiagram?(key: string): void }) {
  // A label or a group typed alone waits here until the other is typed: the model takes both or neither.
  const [pending, setPending] = useState<{ variant: string; variantOf: string } | null>(null);
  const [making, setMaking] = useState(false);
  const label = pending?.variant ?? flow.variant ?? "";
  const group = pending?.variantOf ?? flow.variantOf ?? "";
  const commit = (part: "variant" | "variantOf", v: string) => {
    const next = { variant: label, variantOf: group, [part]: v.trim() };
    if (Boolean(next.variant) !== Boolean(next.variantOf)) {
      setPending(next);
      return Promise.resolve(true);
    }
    setPending(null);
    return mutate(() => api.updateFlow(flow.key, next));
  };
  return (
    <Section title="Variant" count={flow.variant ? 1 : 0} testId="sec-flow-variant" defaultOpen={!!flow.variant}>
      <TextField label="Label" value={label} onCommit={(v) => commit("variant", v)} testId="flow-variant-label" maxLength={VARIANT_LABEL_MAX} placeholder="A, B, control" />
      <TextField label="Group" value={group} onCommit={(v) => commit("variantOf", v)} testId="flow-variant-group" maxLength={VARIANT_GROUP_MAX} placeholder="The name of the path" />
      {pending && <p className="muted small">Fill in both the label and the group: a variant has both.</p>}
      <button onClick={() => setMaking(true)} disabled={!!pending} data-testid="make-variant">
        Make a variant
      </button>
      {making && <MakeVariantDialog flow={flow} mutate={mutate} onOpenDiagram={onOpenDiagram} onClose={() => setMaking(false)} />}
    </Section>
  );
}

function MakeVariantDialog({ flow, mutate, onOpenDiagram, onClose }: { flow: Flow; mutate(fn: () => Promise<unknown>): Promise<boolean>; onOpenDiagram?(key: string): void; onClose(): void }) {
  const inGroup = !!flow.variantOf;
  const [label, setLabel] = useState("");
  const [group, setGroup] = useState(flow.title);
  const [sourceLabel, setSourceLabel] = useState("A");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!label.trim() || busy) return;
    setBusy(true);
    let made = "";
    // A refusal is shown by `mutate` (the server's words) and the dialog stays open.
    const ok = await mutate(async () => {
      const r = await api.makeVariant(flow.key, inGroup ? { label } : { label, group, sourceLabel });
      made = r.key;
    });
    setBusy(false);
    if (ok && made) {
      onClose();
      onOpenDiagram?.(made);
    }
  };
  return (
    <Modal title="Make a variant" onClose={onClose} testId="variant-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <p className="muted small">A copy of this flow, as another variant of {inGroup ? `"${flow.variantOf}"` : "its group"}. Change its steps after.</p>
        <label className="field">
          <span>Label of the new variant</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={VARIANT_LABEL_MAX} autoFocus data-testid="variant-new-label" />
        </label>
        {!inGroup && (
          <>
            <label className="field">
              <span>Group name</span>
              <input value={group} onChange={(e) => setGroup(e.target.value)} maxLength={VARIANT_GROUP_MAX} data-testid="variant-group-name" />
            </label>
            <label className="field">
              <span>This flow's label</span>
              <input value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} maxLength={VARIANT_LABEL_MAX} data-testid="variant-source-label" />
            </label>
          </>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!label.trim() || busy} data-testid="variant-create">
            Make variant
          </button>
        </div>
      </form>
    </Modal>
  );
}
