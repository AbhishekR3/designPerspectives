/**
 * "About this system" on the Import page (COD-02): the answers the code cannot give, saved to the intake.
 * Lists are typed one per line. What the form does not show (known services, scan limits) is kept as it is.
 */

import { useState } from "react";
import { GLOSSARY_LABELS, INTAKE_LABELS, problemText, type IntakeField, type IntakeRows } from "../../../src/shared/intakeWords";
import { api, ApiError } from "../api";
import { errorMessage, notify } from "../common/notify";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { Intake, IntakeDepth, IntakeError } from "../types";
import { formRows, problemsAt, problemsElsewhere, toForm, toIntake, type IntakeForm } from "./intakeText";

const DEPTHS: { id: IntakeDepth; label: string }[] = [
  { id: "c4", label: "All the way down to code (C4)" },
  { id: "c3", label: "Components (C3)" },
  { id: "c2", label: "Containers (C2)" },
  { id: "c1", label: "System context (C1)" },
];

interface Props {
  intake: Intake;
  /** Problems found in the stored intake (a file edited by hand). */
  storedErrors: IntakeError[];
  disabled: boolean;
  onSaved(): void;
}

export function ImportIntake({ intake, storedErrors, disabled, onSaved }: Props) {
  const [form, setForm] = useState<IntakeForm>(() => toForm(intake));
  const [saved, setSaved] = useState(() => JSON.stringify(toForm(intake)));
  const [errors, setErrors] = useState<IntakeError[]>(storedErrors);
  /** The rows the errors speak of: those of the save that was refused. Null: the stored file's. */
  const [rows, setRows] = useState<IntakeRows | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof IntakeForm>(k: K, v: IntakeForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = JSON.stringify(form) !== saved;
  useUnsavedGuard(dirty, { scope: "page:import", message: "The answers about this system are not saved.", onDiscard: () => setForm(JSON.parse(saved) as IntakeForm) });
  const Err = ({ of, id }: { of: IntakeField; id: string }) => {
    const es = problemsAt(errors, of);
    return es.length ? (
      <span className="field-error" role="alert" data-testid={`intake-error-${id}`}>
        {es.map((e) => problemText(e, rows)).join("; ")}
      </span>
    ) : null;
  };
  const wrong = (of: IntakeField) => (problemsAt(errors, of).length ? true : undefined);
  const rest = problemsElsewhere(errors);

  const save = async () => {
    setBusy(true);
    const sent = formRows(form);
    try {
      await api.importIntake(toIntake(intake, form));
      setErrors([]);
      setSaved(JSON.stringify(form));
      notify.success("Saved the answers about this system.");
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && Array.isArray(e.data?.errors)) {
        setErrors(e.data!.errors as IntakeError[]);
        setRows(sent);
      } else notify.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const box = (of: IntakeField, id: string, value: string, onChange: (v: string) => void, opts: { rows?: number; placeholder?: string; hint?: string } = {}) => (
    <label className="field">
      <span>{INTAKE_LABELS[of]}</span>
      <textarea
        rows={opts.rows ?? 2}
        value={value}
        placeholder={opts.placeholder}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-invalid={wrong(of)}
        data-testid={`intake-${id}`}
      />
      {opts.hint && <span className="muted small">{opts.hint}</span>}
      <Err of={of} id={id} />
    </label>
  );

  return (
    <form
      className="intake-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      data-testid="intake-form"
    >
      {rest.length > 0 && (
        <p className="error-text small" role="alert" data-testid="intake-error-other">
          {rest.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join("; ")}
        </p>
      )}
      <div className="intake-grid">
        <label className="field">
          <span>{INTAKE_LABELS["system.name"]}</span>
          <input value={form.name} onChange={(e) => set("name", e.target.value)} disabled={disabled} aria-invalid={wrong("system.name")} data-testid="intake-name" />
          <Err of="system.name" id="name" />
        </label>
        <label className="field">
          <span>{INTAKE_LABELS.audience}</span>
          <input
            value={form.audience}
            onChange={(e) => set("audience", e.target.value)}
            disabled={disabled}
            placeholder="e.g. new engineers, the platform team"
            aria-invalid={wrong("audience")}
            data-testid="intake-audience"
          />
          <Err of="audience" id="audience" />
        </label>
        <label className="field">
          <span>{INTAKE_LABELS.depth}</span>
          <select value={form.depth} onChange={(e) => set("depth", e.target.value as IntakeDepth)} disabled={disabled} data-testid="intake-depth">
            {DEPTHS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <Err of="depth" id="depth" />
        </label>
      </div>
      {box("system.purpose", "purpose", form.purpose, (v) => set("purpose", v), { placeholder: "One or two sentences." })}
      <div className="intake-grid">
        {box("scope.include", "include", form.include, (v) => set("include", v), { hint: "One per line. Leave empty for the whole repository." })}
        {box("scope.exclude", "exclude", form.exclude, (v) => set("exclude", v), { hint: "One per line: generated, old or retired code." })}
        {box("scope.otherRepos", "other-repos", form.otherRepos, (v) => set("otherRepos", v), { hint: "One per line. BMO cannot see them." })}
      </div>
      <div className="intake-grid">
        {box("ownership", "ownership", form.ownership, (v) => set("ownership", v), { placeholder: "Teams, other teams' systems, vendors." })}
        {box("runtime", "runtime", form.runtime, (v) => set("runtime", v), { placeholder: "Cloud or on premises, environments, where the infrastructure code lives." })}
      </div>

      <fieldset className="field intake-glossary" disabled={disabled}>
        <legend>{INTAKE_LABELS.glossary}</legend>
        {form.glossary.map((g, i) => (
          <div className="row" key={i}>
            <input
              value={g.term}
              placeholder={GLOSSARY_LABELS.term}
              aria-label={`Glossary term ${i + 1}`}
              onChange={(e) =>
                set(
                  "glossary",
                  form.glossary.map((x, j) => (j === i ? { ...x, term: e.target.value } : x)),
                )
              }
              data-testid={`intake-term-${i}`}
            />
            <input
              value={g.means}
              placeholder={GLOSSARY_LABELS.means}
              aria-label={`Glossary meaning ${i + 1}`}
              onChange={(e) =>
                set(
                  "glossary",
                  form.glossary.map((x, j) => (j === i ? { ...x, means: e.target.value } : x)),
                )
              }
              data-testid={`intake-means-${i}`}
            />
            <button
              type="button"
              className="ghost small"
              onClick={() =>
                set(
                  "glossary",
                  form.glossary.filter((_, j) => j !== i),
                )
              }
              aria-label={`Remove glossary row ${i + 1}`}
              data-testid={`intake-term-remove-${i}`}
            >
              Remove
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="small" onClick={() => set("glossary", [...form.glossary, { term: "", means: "" }])} data-testid="intake-term-add">
            Add a row
          </button>
        </div>
        <Err of="glossary" id="glossary" />
      </fieldset>

      {box("mustNotOpen", "must-not-open", form.mustNotOpen, (v) => set("mustNotOpen", v), {
        hint: "One path or pattern per line, for example .env or secrets/**. Names that look secret are never sent anyway.",
      })}

      <div className="row">
        <button type="submit" className="primary" disabled={disabled || !dirty || busy} aria-busy={busy} data-testid="intake-save">
          Save
        </button>
        {!dirty && !disabled && <span className="muted small">Saved</span>}
      </div>
    </form>
  );
}
