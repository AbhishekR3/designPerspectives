import { api } from "../api";
import { promptDialog } from "../common/dialogs";
import { Section } from "./formParts";
import { StatusBadge } from "../pages/DecisionsPage";
import { DECISION_KIND_INFO } from "../types";
import type { Common } from "./panelProps";
import { EmptyNote } from "../common/Empty";

type About = Pick<Common, "state" | "mutate" | "onOpenDecision"> & { id: string; name: string };

/** "Record a decision" about an element or relationship (the version shown must be one that can be changed). */
export function RecordDecision({ id, name, mutate, onOpenDecision }: About) {
  const record = async () => {
    const title = await promptDialog({ title: `Record a decision about ${name}`, placeholder: "e.g. Keep it on the relational database", confirmLabel: "Create" });
    if (!title?.trim()) return;
    let made: string | null = null;
    const ok = await mutate(async () => {
      made = (await api.createDecision({ title: title.trim(), affects: [id] })).id;
    });
    if (ok && made) onOpenDecision(made);
  };
  return (
    <button className="add" onClick={() => void record()} data-testid="decision-record-here">
      + Record a decision
    </button>
  );
}

/** The decisions about an element or relationship, and a button to record a new one (REC-04). */
export function DecisionSection(p: About) {
  const { id, state, onOpenDecision } = p;
  const about = state.decisions.filter((d) => d.affects.includes(id));
  return (
    <Section title="Decisions" count={about.length} testId="sec-decisions" footer={!state.readOnly && <RecordDecision {...p} />}>
      {about.length === 0 ? (
        <EmptyNote>No decision is about this yet.</EmptyNote>
      ) : (
        <ul className="dec-mini">
          {about.map((d) => (
            <li key={d.file}>
              <button className="link" onClick={() => onOpenDecision(d.id)} title={`${DECISION_KIND_INFO[d.kind]?.label ?? d.kind} decision`} data-testid={`panel-decision-${d.id}`}>
                {d.id} {d.title}
              </button>
              <StatusBadge status={d.status} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
