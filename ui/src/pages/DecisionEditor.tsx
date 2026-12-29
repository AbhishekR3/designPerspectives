/** The form for one decision record: fields change with the kind (REC-04). Saves the whole record at once. */

import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ReferenceLocalButton } from "../common/LocalFiles";
import { AttachButton, AttachmentStrip, attachmentKey, uploadedAsRef, type Uploaded } from "../common/Attachments";
import { errorMessage } from "../common/notify";
import { TagInput } from "../panels/formParts";
import { Icon } from "../common/icons";
import { useChanged, useUnsavedGuard } from "../common/useUnsavedGuard";
import { impactItems, impactProblem, impactRows, untouched } from "../common/impactText";
import { ImpactFields } from "./ImpactFields";
import { objectName } from "../common/objectName";
import { namedRules, withRule } from "../common/followText";
import { ruleTitle } from "../common/rulesText";
import { COMPLIANCE_RULES } from "../../../src/shared/compliance";
import { isRuleId, RULE_CATEGORY_LABEL, ruleDef, type RuleId } from "../../../src/shared/rules";
import {
  DECISION_KIND_INFO,
  DECISION_KINDS,
  DECISION_STATUS_LABEL,
  DECISION_STATUSES,
  type AppState,
  type AttachmentChange,
  type Decision,
  DECISION_LINK_KINDS,
  type ChecklistItem,
  type DecisionAlternative,
  type DecisionLink,
  type DecisionLinkKind,
  type DecisionKind,
  type DecisionStatus,
  type DecisionTrigger,
} from "../types";

/** Text that looks like a credential. Decision records are committed to git, so they must not hold one. */
const SECRET_TEXT = /\b(pass(word|wd)?|secret|token|api[-_ ]?key|private[-_ ]?key)\b\s*[:=]\s*\S{6,}|\b(sk|pk|ghp|gho|xox[abp]|AKIA)[-_]?[A-Za-z0-9]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;

const LINK_LABEL: Record<DecisionLinkKind, string> = { web: "Web page", code: "File in the repository", local: "File on this computer" };
const LINK_PLACEHOLDER: Record<DecisionLinkKind, string> = { web: "https://…", code: "src/payments/api.ts", local: "~/specs/design.pdf" };
/** What is sent for a link row: trimmed, and lines only on a code link. */
const cleanLink = (l: DecisionLink): DecisionLink => {
  const out: DecisionLink = { title: l.title.trim(), kind: l.kind, target: l.target.trim(), note: l.note.trim() };
  if (l.kind === "code" && l.lines && l.lines.from > 0) out.lines = { from: l.lines.from, to: l.lines.to >= l.lines.from ? l.lines.to : l.lines.from };
  return out;
};

const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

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

/** What a save sends: the decision's fields, and the attachments as a change (never the list itself). */
export type DecisionBody = Partial<Omit<Decision, "attachments">> & { attachments?: AttachmentChange };

interface Props {
  d: Decision;
  state: AppState;
  all: Decision[];
  /** The checklist's items (the assumptions can be cited). */
  items: ChecklistItem[];
  /** The person may add checklist items. */
  canChecklist: boolean;
  onChecklistChanged(): void;
  onCancel(): void;
  onSave(body: DecisionBody): Promise<boolean>;
  /** The changes were discarded to move elsewhere in the app: close the editor. */
  onDiscard(): void;
  /** Set to what Escape does in the editor: its Cancel. */
  escapeRef: React.RefObject<(() => void) | null>;
}

export function DecisionEditor({ d, state, all, items, canChecklist, onChecklistChanged, onCancel, onSave, onDiscard, escapeRef }: Props) {
  const [f, setF] = useState<Decision>(() => structuredClone(d));
  // Conditions are edited as one line each.
  const [conds, setConds] = useState<string[]>(() => d.alternatives.map((a) => a.wouldChooseIf.join("\n")));
  const [busy, setBusy] = useState(false);
  const [newAssumption, setNewAssumption] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const characteristics = state.characteristics.map((c) => c.name);
  const [impacts, setImpacts] = useState(() => impactRows(d.impacts, characteristics));
  // A stored `impacts:` that is no list, which the person chose to replace.
  const [replaced, setReplaced] = useState(false);
  const [tried, setTried] = useState(0);
  const confirmLeave = useUnsavedGuard(useChanged([f, conds, impacts, replaced, newAssumption.trim()]), {
    scope: "page:decisions",
    message: "This decision has changes that are not saved.",
    onDiscard,
  });
  const cancel = async () => (await confirmLeave()) && onCancel();
  useEffect(() => {
    escapeRef.current = () => void cancel();
    return () => void (escapeRef.current = null);
  });
  const set = <K extends keyof Decision>(k: K, v: Decision[K]) => setF((x) => ({ ...x, [k]: v }));
  const setAlt = (i: number, patch: Partial<DecisionAlternative>) =>
    set(
      "alternatives",
      f.alternatives.map((a, j) => (j === i ? { ...a, ...patch } : a)),
    );
  const setTrigger = (i: number, patch: Partial<DecisionTrigger>) =>
    set(
      "triggers",
      f.triggers.map((t, j) => (j === i ? { ...t, ...patch } : t)),
    );
  const setLink = (i: number, patch: Partial<DecisionLink>) =>
    set(
      "links",
      f.links.map((l, j) => (j === i ? { ...l, ...patch } : l)),
    );
  const moveLink = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= f.links.length) return;
    const next = [...f.links];
    [next[i], next[j]] = [next[j], next[i]];
    set("links", next);
  };
  const assumptionItems = items.filter((x) => x.kind === "assumption");
  const adding = useRef<Promise<string | null> | null>(null);
  /** The typed assumption becomes an item of the checklist: its ID, or null when it could not (the reason stands under the field). */
  const addAssumption = (): Promise<string | null> => {
    const text = newAssumption.trim();
    const add = async () => {
      try {
        const { id } = await api.checklistAdd({ text, kind: "assumption" });
        setF((x) => ({ ...x, assumptions: [...x.assumptions, id] }));
        setNewAssumption("");
        setAddError(null);
        onChecklistChanged();
        return id;
      } catch (e) {
        setAddError(errorMessage(e));
        return null;
      }
    };
    return (adding.current ??= add().finally(() => (adding.current = null)));
  };
  const kind = f.kind;
  const hint = DECISION_KIND_INFO[kind].hint;

  const alternatives = () => f.alternatives.map((a, i) => ({ ...a, wouldChooseIf: lines(conds[i] ?? "") }));
  /** What was attached and taken off in this edit, against the record as it was opened. */
  const attachmentChange = (): AttachmentChange | undefined => {
    const before = new Set((d.attachments ?? []).map(attachmentKey));
    const now = new Set((f.attachments ?? []).map(attachmentKey));
    const add = (f.attachments ?? []).filter((a) => !before.has(attachmentKey(a))).map((a) => ("hash" in a ? { hash: a.hash, name: a.name } : { local: a.local, name: a.name }));
    const remove = [...before].filter((k) => !now.has(k));
    return add.length || remove.length ? { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } : undefined;
  };
  // Sent only when it was changed: any `impacts` in a request replaces a hand-written line that is no list.
  const impactsChanged = replaced || (d.impactsRaw === undefined && JSON.stringify(impactItems(impacts)) !== JSON.stringify(d.impacts));
  const body = (): DecisionBody => ({
    title: f.title,
    status: f.status,
    kind: f.kind,
    date: f.date,
    deciders: f.deciders,
    affects: f.affects,
    supersedes: f.supersedes,
    tags: f.tags,
    reviewBy: f.reviewBy,
    decideBy: f.decideBy,
    expires: f.expires,
    appliesTo: f.appliesTo,
    context: f.context,
    decision: f.decision,
    alternatives: alternatives().filter((a) => a.name.trim()),
    consequences: f.consequences,
    compliance: f.compliance,
    links: f.links.filter((l) => l.title.trim() || l.target.trim()).map(cleanLink),
    assumptions: f.assumptions,
    triggers: f.triggers.filter((t) => t.text.trim()),
    ...(impactsChanged ? { impacts: impactItems(impacts) } : {}),
    ...(attachmentChange() ? { attachments: attachmentChange() } : {}),
  });
  const secret = SECRET_TEXT.test(JSON.stringify(body()));

  /** Every condition of every alternative becomes a revisit trigger (once). */
  const copyConditions = () => {
    const have = new Set(f.triggers.map((t) => t.text));
    const add: DecisionTrigger[] = [];
    alternatives().forEach((a) => a.wouldChooseIf.forEach((c) => !have.has(c) && (have.add(c), add.push({ text: c, met: false, alternative: a.name }))));
    set("triggers", [...f.triggers, ...add]);
  };
  const anyConditions = conds.some((c) => lines(c).length);

  const objects = [...state.elements.map((e) => ({ id: e.id, label: e.name })), ...state.relationships.map((r) => ({ id: r.id, label: objectName(state, r.id) ?? r.id }))];
  const others = all.filter((x) => x.id !== d.id && !x.error);

  return (
    <form
      className="dec-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        // A row with nothing in it is nothing, but not in place of a line that is replaced: that would delete the line without a word.
        if (impactsChanged && impacts.some((r) => (replaced || !untouched(r)) && impactProblem(r, impacts))) return setTried((n) => n + 1);
        setBusy(true);
        void (async () => {
          // An assumption that is typed and not added yet belongs to the decision that is saved.
          const typed = newAssumption.trim() ? await addAssumption() : undefined;
          if (typed !== null) await onSave(typed ? { ...body(), assumptions: [...f.assumptions, typed] } : body());
        })().finally(() => setBusy(false));
      }}
      data-testid="decision-editor"
    >
      <div className="dec-record-top">
        <span className="dec-num">{d.id}</span>
        <span className="muted">Editing</span>
        <span className="grow" />
        <button type="button" className="ghost" onClick={() => void cancel()} data-testid="decision-cancel">
          Cancel
        </button>
        <button type="submit" className="primary" disabled={busy || !f.title.trim()} data-testid="decision-save">
          Save
        </button>
      </div>

      <label className="field">
        <span>Title</span>
        <input value={f.title} onChange={(e) => set("title", e.target.value)} data-testid="decision-title" />
      </label>
      <div className="dec-grid">
        <label className="field">
          <span>Kind</span>
          <select value={kind} onChange={(e) => set("kind", e.target.value as DecisionKind)} data-testid="decision-kind">
            {DECISION_KINDS.map((k) => (
              <option key={k} value={k}>
                {DECISION_KIND_INFO[k].label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Status</span>
          <select value={f.status} onChange={(e) => set("status", e.target.value as DecisionStatus)} data-testid="decision-status">
            {DECISION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {DECISION_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Date</span>
          <input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} />
        </label>
        <label className="field">
          <span>Review by</span>
          <input type="date" value={f.reviewBy} onChange={(e) => set("reviewBy", e.target.value)} data-testid="decision-review-by" />
        </label>
        {(kind === "deferred" || f.decideBy) && (
          <label className="field">
            <span>Decide by</span>
            <input type="date" value={f.decideBy} onChange={(e) => set("decideBy", e.target.value)} data-testid="decision-decide-by" />
          </label>
        )}
        {(kind === "time-boxed" || f.expires) && (
          <label className="field">
            <span>Expires</span>
            <input type="date" value={f.expires} onChange={(e) => set("expires", e.target.value)} data-testid="decision-expires" />
          </label>
        )}
      </div>
      <p className="muted small dec-hint">
        <strong>{DECISION_KIND_INFO[kind].label}:</strong> {hint}
      </p>
      {(kind === "policy" || f.appliesTo) && (
        <label className="field">
          <span>Applies to</span>
          <input value={f.appliesTo} onChange={(e) => set("appliesTo", e.target.value)} placeholder="e.g. every service that stores personal data" data-testid="decision-applies-to" />
        </label>
      )}
      <TagInput label="Decided by" value={f.deciders} suggestions={[...new Set(all.flatMap((x) => x.deciders))]} onChange={(v) => set("deciders", v)} placeholder="Add a person or team…" />
      <div className="field">
        <span>About</span>
        <div className="chips">
          {f.affects.map((id) => (
            <span className="chip" key={id}>
              {objectName(state, id) ?? `${id} (removed)`}
              <button
                type="button"
                className="icon"
                aria-label="Remove"
                onClick={() =>
                  set(
                    "affects",
                    f.affects.filter((x) => x !== id),
                  )
                }
              >
                ×
              </button>
            </span>
          ))}
          <select
            value=""
            onChange={(e) => e.target.value && set("affects", [...f.affects, e.target.value])}
            aria-label="Add an element or relationship"
            className="chip-input"
            data-testid="decision-affects-add"
          >
            <option value="">Add an element or relationship…</option>
            {objects
              .filter((o) => !f.affects.includes(o.id))
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
          </select>
        </div>
      </div>
      {(kind === "reversal" || f.supersedes.length > 0) && (
        <div className="field">
          <span>Replaces</span>
          <div className="chips">
            {f.supersedes.map((id) => (
              <span className="chip" key={id}>
                {id} {all.find((x) => x.id === id)?.title}
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove"
                  onClick={() =>
                    set(
                      "supersedes",
                      f.supersedes.filter((x) => x !== id),
                    )
                  }
                >
                  ×
                </button>
              </span>
            ))}
            <select
              value=""
              onChange={(e) => e.target.value && set("supersedes", [...f.supersedes, e.target.value])}
              aria-label="Replaces decision"
              className="chip-input"
              data-testid="decision-supersedes-add"
            >
              <option value="">Add a decision this replaces…</option>
              {others
                .filter((o) => !f.supersedes.includes(o.id))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id} {o.title}
                  </option>
                ))}
            </select>
          </div>
          <span className="muted small">When this decision is accepted, the ones it replaces are marked superseded.</span>
        </div>
      )}
      <TagInput label="Tags" value={f.tags} suggestions={[...new Set(all.flatMap((x) => x.tags))]} onChange={(v) => set("tags", v)} placeholder="Add a tag…" />

      <label className="field">
        <span>Context</span>
        <textarea rows={4} value={f.context} onChange={(e) => set("context", e.target.value)} placeholder="What is the situation, and what forces are at play?" data-testid="decision-context" />
      </label>
      <label className="field">
        <span>{kind === "deferred" ? "Where it stands" : "Decision"}</span>
        <textarea
          rows={4}
          value={f.decision}
          onChange={(e) => set("decision", e.target.value)}
          placeholder={kind === "deferred" ? "What is missing before this can be decided, and the current thinking." : kind === "policy" ? "The rule." : "What we chose."}
          data-testid="decision-decision"
        />
      </label>

      <div className="field">
        <span>{kind === "conditional" ? "What we would choose instead, and when" : "Alternatives considered"}</span>
        <div className="dec-alts edit">
          {f.alternatives.map((a, i) => (
            <div key={i} className="dec-alt" data-testid={`decision-alt-${i}`}>
              <div className="row">
                <input
                  value={a.name}
                  onChange={(e) => setAlt(i, { name: e.target.value })}
                  placeholder="Option, e.g. Streaming pipeline"
                  aria-label="Alternative"
                  data-testid={`decision-alt-${i}-name`}
                />
                <button
                  type="button"
                  className="ghost icon"
                  aria-label="Remove this alternative"
                  title="Remove this alternative"
                  onClick={() => {
                    set(
                      "alternatives",
                      f.alternatives.filter((_, j) => j !== i),
                    );
                    setConds(conds.filter((_, j) => j !== i));
                  }}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
              <label className="field">
                <span>Why not now</span>
                <textarea rows={2} value={a.whyNot} onChange={(e) => setAlt(i, { whyNot: e.target.value })} data-testid={`decision-alt-${i}-why`} />
              </label>
              <label className="field">
                <span>We would choose it if… (one condition per line)</span>
                <textarea
                  rows={2}
                  value={conds[i] ?? ""}
                  onChange={(e) => setConds(Object.assign([...conds], { [i]: e.target.value }))}
                  placeholder="we had a platform team on call"
                  data-testid={`decision-alt-${i}-if`}
                />
              </label>
              {a.notes && (
                <label className="field">
                  <span>Notes</span>
                  <textarea rows={2} value={a.notes} onChange={(e) => setAlt(i, { notes: e.target.value })} />
                </label>
              )}
            </div>
          ))}
          <button
            type="button"
            className="add"
            onClick={() => {
              set("alternatives", [...f.alternatives, { name: "", whyNot: "", wouldChooseIf: [], notes: "" }]);
              setConds([...conds, ""]);
            }}
            data-testid="decision-alt-add"
          >
            + Add an alternative
          </button>
        </div>
      </div>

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

      <label className="field">
        <span>Compliance</span>
        <textarea
          rows={2}
          value={f.compliance}
          onChange={(e) => set("compliance", e.target.value)}
          placeholder="How is this decision checked? By hand or by a test; it can name a rule later."
          data-testid="decision-compliance"
        />
      </label>
      <AddRule text={f.compliance} onAdd={(rule) => set("compliance", withRule(f.compliance, rule))} />

      <div className="field">
        <span>Assumptions</span>
        <div className="chips">
          {f.assumptions.map((id) => {
            const item = items.find((x) => x.id === id);
            return (
              <span className="chip" key={id}>
                {item ? item.text : "Not in the checklist"}
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove"
                  onClick={() =>
                    set(
                      "assumptions",
                      f.assumptions.filter((x) => x !== id),
                    )
                  }
                >
                  ×
                </button>
              </span>
            );
          })}
          <select
            value=""
            onChange={(e) => e.target.value && set("assumptions", [...f.assumptions, e.target.value])}
            aria-label="Cite an assumption from the checklist"
            className="chip-input"
            data-testid="decision-assumption-add"
          >
            <option value="">Cite an assumption from the checklist…</option>
            {assumptionItems
              .filter((x) => !f.assumptions.includes(x.id))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.text}
                </option>
              ))}
          </select>
        </div>
        {canChecklist && (
          <div className="row">
            <input
              value={newAssumption}
              onChange={(e) => setNewAssumption(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (newAssumption.trim()) void addAssumption();
                }
              }}
              placeholder="Add as assumption… (a new checklist item)"
              aria-label="Add as assumption"
              data-testid="decision-assumption-new"
            />
            <button type="button" className="add" disabled={!newAssumption.trim()} onClick={() => void addAssumption()} data-testid="decision-assumption-new-add">
              + Add
            </button>
          </div>
        )}
        {addError && (
          <span className="danger-text small" role="alert">
            {addError}
          </span>
        )}
      </div>

      <div className="field">
        <span>Links</span>
        <div className="dec-link-rows">
          {f.links.map((l, i) => (
            <div key={i} className="dec-link-row" data-testid={`decision-link-row-${i}`}>
              <div className="row">
                <select value={l.kind} onChange={(e) => setLink(i, { kind: e.target.value as DecisionLinkKind })} aria-label="Kind of link" data-testid={`decision-link-${i}-kind`}>
                  {DECISION_LINK_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {LINK_LABEL[k]}
                    </option>
                  ))}
                </select>
                <input value={l.title} onChange={(e) => setLink(i, { title: e.target.value })} placeholder="Title" aria-label="Link title" data-testid={`decision-link-${i}-title`} />
                <button type="button" className="ghost icon" aria-label="Move this link up" disabled={i === 0} onClick={() => moveLink(i, -1)}>
                  ↑
                </button>
                <button type="button" className="ghost icon" aria-label="Move this link down" disabled={i === f.links.length - 1} onClick={() => moveLink(i, 1)}>
                  ↓
                </button>
                <button
                  type="button"
                  className="ghost icon"
                  aria-label="Remove this link"
                  onClick={() =>
                    set(
                      "links",
                      f.links.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
              <div className="row">
                <input
                  value={l.target}
                  onChange={(e) => setLink(i, { target: e.target.value })}
                  placeholder={LINK_PLACEHOLDER[l.kind]}
                  aria-label="Link target"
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
                        setLink(i, { lines: from > 0 ? { from, to: Math.max(from, l.lines?.to ?? from) } : undefined });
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
                      onChange={(e) => l.lines && setLink(i, { lines: { from: l.lines.from, to: Math.max(l.lines.from, Number(e.target.value) || l.lines.from) } })}
                      placeholder="To line"
                      aria-label="To line"
                      data-testid={`decision-link-${i}-to`}
                    />
                  </>
                )}
              </div>
              {l.kind === "local" && <span className="muted small">dp stores only the path. Teammates see it but may not have the file.</span>}
              <input value={l.note} onChange={(e) => setLink(i, { note: e.target.value })} placeholder="Note (optional)" aria-label="Link note" data-testid={`decision-link-${i}-note`} />
            </div>
          ))}
          <button type="button" className="add" onClick={() => set("links", [...f.links, { title: "", kind: "web", target: "", note: "" }])} data-testid="decision-link-add">
            + Add a link
          </button>
        </div>
      </div>

      <div className="field" data-testid="decision-attachments">
        <span>Attachments</span>
        <AttachmentStrip
          noOpen
          items={f.attachments}
          onRemove={(a) =>
            set(
              "attachments",
              (f.attachments ?? []).filter((x) => attachmentKey(x) !== attachmentKey(a)),
            )
          }
        />
        <div className="row">
          {state.can.attach && (
            <AttachButton
              onUploaded={(files: Uploaded[]) =>
                // Added to the list as it is when the upload ends: a file removed while it uploaded stays removed.
                setF((x) => {
                  const now = x.attachments ?? [];
                  return { ...x, attachments: [...now, ...files.filter((u) => !now.some((a) => attachmentKey(a) === u.hash)).map(uploadedAsRef)] };
                })
              }
            />
          )}
          <ReferenceLocalButton
            onAdd={(l) =>
              setF((x) => {
                const now = x.attachments ?? [];
                return now.some((a) => attachmentKey(a) === l.local) ? x : { ...x, attachments: [...now, uploadedAsRef({ hash: "", type: "text", size: 0, ...l })] };
              })
            }
          />
        </div>
      </div>

      <label className="field">
        <span>Consequences</span>
        <textarea rows={3} value={f.consequences} onChange={(e) => set("consequences", e.target.value)} placeholder="What becomes easier or harder because of this." />
      </label>

      <div className="field">
        <span>Revisit when</span>
        <ul className="dec-triggers edit">
          {f.triggers.map((t, i) => (
            <li key={i}>
              <input type="checkbox" checked={t.met} onChange={(e) => setTrigger(i, { met: e.target.checked })} aria-label="Happened" title="It happened" />
              <input
                value={t.text}
                onChange={(e) => setTrigger(i, { text: e.target.value })}
                placeholder="Something that would change the answer"
                aria-label="Trigger"
                data-testid={`decision-trigger-${i}-text`}
              />
              <select value={t.alternative} onChange={(e) => setTrigger(i, { alternative: e.target.value })} aria-label="Would favour">
                <option value="">—</option>
                {f.alternatives
                  .filter((a) => a.name.trim())
                  .map((a) => (
                    <option key={a.name} value={a.name}>
                      → {a.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="ghost icon"
                aria-label="Remove this trigger"
                onClick={() =>
                  set(
                    "triggers",
                    f.triggers.filter((_, j) => j !== i),
                  )
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <button type="button" className="add" onClick={() => set("triggers", [...f.triggers, { text: "", met: false, alternative: "" }])} data-testid="decision-trigger-add">
            + Add a trigger
          </button>
          {anyConditions && (
            <button type="button" className="add" onClick={copyConditions} title="Each condition under the alternatives becomes a trigger to watch" data-testid="decision-copy-conditions">
              + Watch the alternatives' conditions
            </button>
          )}
        </div>
      </div>

      {secret && (
        <p className="warn-note" data-testid="decision-secret-warning">
          <Icon name="warning" size={14} /> This text looks like it contains a password or key. Decision records are committed to git: remove it before saving.
        </p>
      )}
    </form>
  );
}
