/**
 * Rules (MOD-20, Wave 8): a page over the diagram with every check dp makes. The presets with their rules, dp's own checks and
 * those of the checklist, each with what it means, whether it is on, how serious it is, its limits, its reference notes and its
 * findings. What a rule is called and means is the one table src/shared/rules.ts; what a team changed is `state.rulesSettings`,
 * part of the version shown. The address names a rule: `p=rules/<rule>` opens it. Not in a static export.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import {
  canChangeSeverity,
  canSwitch,
  isRuleId,
  presetDef,
  ruleDef,
  ruleState,
  type PresetId,
  type RuleChange,
  type RuleId,
  type RuleParam,
  type RuleParamValue,
  type RulesSettings,
} from "../../../src/shared/rules";
import { api, ApiError } from "../api";
import { FindingsList } from "../common/Findings";
import { isContractRule } from "../common/contractsText";
import { SEVERITIES, SEVERITY_WORD } from "../common/findingsText";
import { useColours } from "../hooks/useTheme";
import { Icon } from "../common/icons";
import { forgetTyped, useSavedHere } from "../common/leaveField";
import { notify } from "../common/notify";
import {
  alsoInText,
  changedText,
  CHECKLIST_ONLY,
  CHECKLIST_RULES_LISTED,
  chooseSeverity,
  CLASS_TEXT,
  countByRule,
  countText,
  isChanged,
  keptText,
  limitRange,
  limitSaid,
  limitText,
  NO_COUNT,
  ofRule,
  otherNotChecked,
  OWN_RULES,
  PRESET_RULES,
  presetFoundText,
  presetsOnText,
  PROBLEM_NOTE,
  readLimit,
  ruleOfPage,
  rulesOnText,
  rulesPage,
  ruleTitle,
  sameLimit,
  setLimit,
  severityReason,
  startersHelp,
  staysText,
  stillChecking,
  switchRule,
  whyText,
  type RuleCount,
} from "../common/rulesText";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import type { FindingsApi } from "../hooks/useFindings";
import { useFindingTargets, type FindingTargets } from "../hooks/useFindingTargets";
import { useReferenceNotes, type ReferenceNotes } from "../hooks/useReferenceNotes";
import { usePageEscape } from "../common/usePageEscape";
import type { AppState, FindingSeverity } from "../types";

interface Props {
  state: AppState;
  findings: FindingsApi;
  /** As on the Findings page. */
  mark(finding: string): (() => Promise<boolean>) | null;
  /** This person may change the rules of the version shown (a change of the model). */
  can: boolean;
  /** The address of the page: `rules`, or `rules/<rule>`. */
  page: string;
  /** Write another address of this page, in place. */
  onPage(next: string): void;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  onClose(): void;
  onOpenFindings(): void;
  onOpenNote(slug: string): void;
  /** Show an element, or the line of a relationship, on its diagram (closes the page). */
  onReveal(id: string): void;
  onOpenDiagram(key: string): void;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  /** Open the form that asks BMO about patterns; absent when this person may not run BMO. */
  onAskBmo?(): void;
}

/** What each rule on the page needs of the page. */
interface Ctx {
  settings: RulesSettings;
  can: boolean;
  tagGroups: readonly string[];
  findings: FindingsApi;
  counts: Map<string, RuleCount> | null;
  targets: FindingTargets;
  notes: ReferenceNotes;
  /** These people may add reference notes here. */
  canNote: boolean;
  opened: ReadonlySet<RuleId>;
  /** Open or close a rule; `show` opens it, scrolls to it and moves the focus there. */
  toggle(rule: RuleId): void;
  show(rule: RuleId): void;
  /** One change of one rule. `said` is read out, and with `count` also what the rule found, once that is known. */
  change(rule: RuleId, change: RuleChange | null, said: string, count?: boolean): Promise<void>;
  /** A limit of a rule: null when saved, else why it was refused, for the field. */
  limit(rule: RuleId, p: RuleParam, value: RuleParamValue): Promise<string | null>;
  /** A limit was refused: its field, which says why, is brought back into sight when it was folded away meanwhile. */
  unfold(rule: RuleId): void;
  onOpenNote(slug: string): void;
  onOpenFile: Props["onOpenFile"];
  mark: Props["mark"];
  noAcknowledge?(rule: string): boolean;
}

/** Why nothing can be changed here, for a page that shows everything as text. */
function readOnlyText(state: AppState): string {
  if (state.model.ref.startsWith("ref:")) return "This is an earlier version from git, so the rules can only be read.";
  if (state.readOnlyServer) return "This server is read-only, so the rules can only be read.";
  return "You can read the rules here, not change them.";
}

export function RulesPage({ state, findings, mark, can, page, onPage, mutate, onClose, onOpenFindings, onOpenNote, onReveal, onOpenDiagram, onOpenFile, onAskBmo }: Props) {
  const { data, error } = findings;
  const settings = state.rulesSettings;
  const asked = ruleOfPage(page) ?? null;
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [opened, setOpened] = useState<ReadonlySet<RuleId>>(new Set());
  /** The presets a person opened or closed, or an address opened. */
  const [folds, setFolds] = useState<Partial<Record<PresetId, boolean>>>({});
  /**
   * Those that show their rules unless a person folds them: they were on, or a rule of theirs was switched on by itself, since the
   * page opened. Switched off, they stay open, so that nothing goes from under the pointer or the focus. A rule that is on with
   * another preset opens nothing: that would move the switch just pressed.
   */
  const used = useRef(new Set<PresetId>());
  const [said, setSaid] = useState("");
  /** What a rule or a preset found is read out too, once it is known: after it was switched on or given another limit. */
  const [counted, setCounted] = useState("");
  const [awaited, setAwaited] = useState<{ rule: RuleId } | { preset: PresetId } | null>(null);
  const [retried, setRetried] = useState(false);
  const targets = useFindingTargets(state, onReveal, onOpenDiagram);
  const notes = useReferenceNotes();
  const counts = useMemo(() => (data ? countByRule(data) : null), [data]);
  const others = data ? otherNotChecked(data) : [];

  // Not while a reason or a limit is being typed, which take the key themselves.
  usePageEscape(root, onClose, { not: ".finding-form, [data-typing]" });

  /** The address this page wrote itself when a rule was opened or closed on it: nothing is to move then. */
  const written = useRef<string | null>(null);
  const write = (next: string) => {
    if (next === page) return;
    written.current = next;
    onPage(next);
  };
  const [going, setGoing] = useState<{ rule: RuleId } | null>(null);
  const unfold = useCallback((rule: RuleId) => {
    setOpened((o) => new Set(o).add(rule));
    const preset = PRESET_RULES.find((p) => p.rules.some((r) => r.id === rule && !r.under))?.id;
    if (preset) setFolds((f) => ({ ...f, [preset]: true }));
  }, []);
  const goTo = useCallback(
    (rule: RuleId) => {
      unfold(rule);
      setGoing({ rule });
    },
    [unfold],
  );
  // Once its preset is open: what is folded away takes no focus.
  useEffect(() => {
    if (!going) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-rule-heading="${CSS.escape(going.rule)}"]`);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  }, [going]);
  const arrived = useRef(false);
  useEffect(() => {
    const own = written.current === page;
    written.current = null;
    if (own) return;
    if (asked !== null && isRuleId(asked)) goTo(asked);
    else if (!arrived.current) heading.current?.focus({ preventScroll: true });
    arrived.current = true;
  }, [page, asked, goTo]);

  const say = (what: string) => {
    setSaid(what);
    setCounted("");
    setAwaited(null);
  };
  /** The changes made here, which say themselves what they did: those on their way, and one that was said since the last drawing. */
  const own = useRef({ saving: 0, said: false });
  const save = async (fn: () => Promise<unknown>, what: string): Promise<boolean> => {
    // Emptied first: the same sentence twice in a row would not be read the second time.
    say("");
    own.current.saving++;
    const ok = await mutate(fn);
    own.current.saving--;
    own.current.said = ok;
    if (ok) setSaid(what);
    return ok;
  };
  // Changed by something else, such as undo: what was said last may no longer hold, and the change can be far from the focus.
  const last = useRef({ settings, model: state.model.ref });
  useEffect(() => {
    const was = last.current;
    last.current = { settings, model: state.model.ref };
    const changed = was.model === state.model.ref && !own.current.saving && !own.current.said && changedText(was.settings, settings);
    if (changed) say(changed);
  }, [settings, state.model.ref]);
  useEffect(() => {
    own.current.said = false;
  });
  useEffect(() => {
    if (!awaited || !counts || error || JSON.stringify(findings.askedWith) !== JSON.stringify(settings)) return;
    if (!("rule" in awaited ? ruleState(settings, awaited.rule).on : settings.presets.includes(awaited.preset))) return;
    setAwaited(null);
    if ("rule" in awaited) setCounted(`${ruleTitle(awaited.rule)}: ${countText(counts.get(awaited.rule) ?? NO_COUNT)}.`);
    else setCounted(`${presetDef(awaited.preset).title}: ${presetFoundText(counts, settings, awaited.preset)}.`);
  }, [awaited, counts, error, findings.askedWith, settings]);
  // Retry goes with its message when it worked, so the focus goes to the head of the page.
  useEffect(() => {
    if (!retried || findings.loading) return;
    setRetried(false);
    say(error ? `Could not load the findings: ${error}` : "The findings are loaded.");
    if (!error) heading.current?.focus();
  }, [retried, findings.loading, error]);
  const ctx: Ctx = {
    settings,
    can,
    tagGroups: state.tagGroups.map((g) => g.name),
    findings,
    counts,
    mark,
    noAcknowledge: state.partial ? isContractRule : undefined,
    targets,
    notes,
    canNote: state.can.reference && !state.model.ref.startsWith("ref:"),
    opened,
    toggle: (rule) => {
      const open = !opened.has(rule);
      if (!open && atRefused(root.current?.querySelector(`[data-rule-heading="${CSS.escape(rule)}"]`)?.closest(".rule"))) return;
      setOpened((o) => {
        const next = new Set(o);
        if (open) next.add(rule);
        else next.delete(rule);
        return next;
      });
      if (open) write(rulesPage(rule));
      else if (asked === rule) write(rulesPage());
    },
    show: (rule) => {
      write(rulesPage(rule));
      goTo(rule);
    },
    change: async (rule, change, what, count = false) => {
      if ((await save(() => api.changeRules({ overrides: { [rule]: change } }), what)) && count) setAwaited({ rule });
    },
    limit: async (rule, p, value) => {
      let refused: string | null = null;
      const ok = await save(
        () =>
          api.changeRules({ overrides: { [rule]: setLimit(p, value) } }).catch((e: unknown) => {
            // What the server says of the value belongs at the field; anything else is shown as that of any other edit.
            if (!(e instanceof ApiError) || e.status !== 422) throw e;
            refused = e.message;
          }),
        "",
      );
      if (refused !== null) return refused;
      if (!ok) return "Not saved.";
      setSaid(`Saved: ${limitSaid(p, value)}.`);
      if (ruleState(settings, rule).on) setAwaited({ rule });
      return null;
    },
    unfold,
    onOpenNote,
    onOpenFile,
  };

  const switchPreset = async (id: PresetId, on: boolean) => {
    const what = [`${presetDef(id).title} is ${on ? "on" : "off"}.`, on ? null : staysText(settings, id), keptText(settings, id)].filter(Boolean).join(" ");
    if (!(await save(() => api.changeRules({ presets: { [id]: on } }), what)) || !on) return;
    setFolds((f) => ({ ...f, [id]: true }));
    setAwaited({ preset: id });
  };

  return (
    <div ref={root} className="page" data-testid="rules-page">
      <header className="page-head">
        <button className="ghost" onClick={onClose} title="Back to the diagram" data-testid="rules-close">
          <Icon name="back" size={14} /> Diagram
        </button>
        <h1 ref={heading} tabIndex={-1}>
          Rules
        </h1>
        <span className="muted small page-sub">{state.model.ref === "main" ? "Main model" : state.model.title}</span>
        <span className="grow" />
        {onAskBmo && (
          <button onClick={onAskBmo} title="Ask BMO about patterns and anti-patterns in a part of the design" data-testid="rules-ask-bmo">
            Ask BMO about patterns
          </button>
        )}
        <button onClick={onOpenFindings} title="Findings: what the rules found in this version" data-testid="rules-findings">
          Findings
        </button>
      </header>
      <div className="notes-body-wrap rules">
        <p className="visually-hidden" role="status" data-testid="rules-said">
          {said}
        </p>
        <p className="visually-hidden" role="status" data-testid="rules-counted">
          {counted}
        </p>
        <p className="muted">A rule never stops a save: what it finds is listed as a finding, here, on the Findings page and in dp check.</p>
        {!can && (
          <p className="muted" data-testid="rules-read-only">
            {readOnlyText(state)}
          </p>
        )}
        {asked !== null && !isRuleId(asked) && (
          <p role="alert" data-testid="rules-unknown">
            This version of dp has no rule called “{asked}”.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            Could not load the findings: {error}{" "}
            <button
              className="small"
              aria-busy={findings.loading}
              onClick={() => {
                say("");
                setRetried(true);
                findings.reload();
              }}
            >
              Retry
            </button>
          </p>
        )}
        {others.length > 0 && (
          <div className="rules-others" data-testid="rules-not-checked">
            <p>Not checked</p>
            <ul>
              {others.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

        <section aria-labelledby="rules-presets">
          <h2 id="rules-presets">Presets</h2>
          <p className="muted">
            A preset switches its rules on together. <span data-testid="presets-on">{presetsOnText(settings)}</span>
          </p>
          {PRESET_RULES.map(({ id, rules }) => {
            const def = presetDef(id);
            const on = settings.presets.includes(id);
            const kept = keptText(settings, id);
            const running = rules.filter((r) => ruleState(settings, r.id).on);
            if (on || running.some((r) => ruleState(settings, r.id).why === "alone")) used.current.add(id);
            const open = folds[id] ?? used.current.has(id);
            const checking = !counts || running.some((r) => isChecking(ctx, r.id));
            const found = !running.length || (error && checking) ? null : checking ? "Checking…" : presetFoundText(counts, settings, id);
            return (
              <section key={id} className="preset" aria-labelledby={`preset-${id}`} data-testid={`preset-${id}`}>
                <div className="rule-head">
                  <Switch on={on} name={def.title} can={can} onChange={(v) => void switchPreset(id, v)} testId={`preset-on-${id}`} />
                  <h3 id={`preset-${id}`}>
                    <button
                      className="ghost fold"
                      aria-expanded={open}
                      aria-controls={open ? `preset-rules-${id}` : undefined}
                      onClick={(e) => !(open && atRefused(e.currentTarget.closest(".preset"))) && setFolds((f) => ({ ...f, [id]: !open }))}
                      data-testid={`preset-fold-${id}`}
                    >
                      <Icon name="chevron" size={12} className="fold-mark" /> {def.title}
                    </button>
                  </h3>
                  <span className="muted small rule-stands" data-testid={`preset-count-${id}`}>
                    {[rulesOnText(settings, id), found].filter(Boolean).join(", ")}
                  </span>
                </div>
                <p>{def.description}</p>
                {kept && (
                  <p className="muted small" data-testid={`preset-kept-${id}`}>
                    {kept}
                  </p>
                )}
                <ul id={`preset-rules-${id}`} className="rule-list" role="list" hidden={!open}>
                  {rules.map((r) => (r.under ? <Elsewhere key={r.id} id={r.id} under={r.under} ctx={ctx} /> : <Rule key={r.id} id={r.id} level={4} preset={id} ctx={ctx} />))}
                </ul>
              </section>
            );
          })}
        </section>

        <section aria-labelledby="rules-own">
          <h2 id="rules-own">dp&apos;s own checks</h2>
          <p className="muted">On in every project until they are switched off.</p>
          {/* Named with "dp's own checks" too: a preset above is called "Structure" or "Data" as well. */}
          {OWN_RULES.map((g) => (
            <section key={g.category} aria-labelledby={`rules-own rules-own-${g.category}`}>
              <h3 id={`rules-own-${g.category}`}>{g.label}</h3>
              <ul className="rule-list" role="list">
                {g.rules.map((r) => (
                  <Rule key={r} id={r} level={4} ctx={ctx} />
                ))}
              </ul>
            </section>
          ))}
        </section>

        <section aria-labelledby="rules-checklist">
          <h2 id="rules-checklist">From the checklist</h2>
          <p className="muted">The checklist makes these checks for its items. Switch one on to have it as a finding too, also in dp check.</p>
          <ul className="rule-list" role="list">
            {CHECKLIST_RULES_LISTED.map((r) => (
              <Rule key={r} id={r} level={3} ctx={ctx} />
            ))}
            {CHECKLIST_ONLY.map((r) => (
              <li key={r} className="rule" data-testid={`rule-${r}`}>
                <h3 className="rule-title rule-text" tabIndex={-1} data-rule-heading={r}>
                  {ruleTitle(r)}
                </h3>
                <p className="muted">Only on the checklist. {ruleDef(r).checklistOnly}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/** What is to be folded away holds a limit that was refused, whose field says why: the focus goes there, and it stays open. */
function atRefused(box: Element | null | undefined): boolean {
  const field = box?.querySelector<HTMLElement>('.rule-limit [aria-invalid="true"]');
  field?.focus();
  return !!field;
}

/** Switched on, or given another limit, and the findings on screen are from before that. */
const isChecking = (ctx: Ctx, rule: RuleId): boolean => stillChecking(ctx.findings.askedWith, ctx.settings, rule);

/** On or off, in a word: with a check box, named after what it switches, where it can be changed. */
function Switch({ on, name, can, onChange, testId }: { on: boolean; name: string; can: boolean; onChange(on: boolean): void; testId: string }) {
  if (!can)
    return (
      <span className="rule-switch muted small" data-testid={testId}>
        {on ? "On" : "Off"}
      </span>
    );
  return (
    <label className="rule-switch small">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={name} data-testid={testId} />
      <span aria-hidden="true">{on ? "On" : "Off"}</span>
    </label>
  );
}

/** What a rule that is on found, and how serious that is. */
function Stands({ id, ctx, testId }: { id: RuleId; ctx: Ctx; testId?: string }) {
  const st = ruleState(ctx.settings, id);
  if (!st.on) return null;
  return (
    <span className="rule-stands">
      <span className="muted small" data-testid={testId}>
        {isChecking(ctx, id) ? (ctx.findings.error ? "" : "Checking…") : countText(ctx.counts?.get(id) ?? NO_COUNT)}
      </span>
      <Severity severity={st.severity} />
    </span>
  );
}

/** A rule that a preset above shows already: where it stands, and the way to it. It has one switch, up there. */
function Elsewhere({ id, under, ctx }: { id: RuleId; under: PresetId; ctx: Ctx }) {
  return (
    <li className="rule" data-testid={`rule-elsewhere-${id}`}>
      <div className="rule-head">
        <span className="rule-switch muted small">{ruleState(ctx.settings, id).on ? "On" : "Off"}</span>
        <span className="rule-title rule-elsewhere">
          <button className="link" onClick={() => ctx.show(id)}>
            {ruleTitle(id)}
          </button>{" "}
          <span className="muted small">shown under {presetDef(under).title}</span>
        </span>
        <Stands id={id} ctx={ctx} />
      </div>
    </li>
  );
}

function Rule({ id, level, preset, ctx }: { id: RuleId; level: 3 | 4; preset?: PresetId; ctx: Ctx }) {
  const def = ruleDef(id);
  const st = ruleState(ctx.settings, id);
  const uid = useId();
  const open = ctx.opened.has(id);
  // Kept once it was opened: a limit or a reason being written in it is still there when it is opened again.
  const seen = useRef(false);
  if (open) seen.current = true;
  const heading = useRef<HTMLHeadingElement>(null);
  // A button under the rule can go with what it did, or with an undo ("Back to the default", "Add starter entries"): the focus stays
  // with the rule then. The list of findings sees to its own.
  const inBody = useRef(false);
  useEffect(() => {
    if (!inBody.current || document.activeElement !== document.body) return;
    inBody.current = false;
    heading.current?.querySelector("button")?.focus();
  });
  const Title = `h${level}` as "h3" | "h4";
  const also = preset && alsoInText(id, preset);
  return (
    <li className="rule" data-testid={`rule-${id}`}>
      <div className="rule-head">
        <Switch
          on={st.on}
          name={def.title}
          can={ctx.can && canSwitch(id)}
          onChange={(on) => void ctx.change(id, switchRule(ctx.settings, id, on), `${def.title}: ${on ? "on" : "off"}.`, on)}
          testId={`rule-on-${id}`}
        />
        <Title ref={heading} className="rule-title" tabIndex={-1} data-rule-heading={id}>
          <button className="ghost fold" aria-expanded={open} aria-controls={open ? `${uid}-body` : undefined} onClick={() => ctx.toggle(id)} data-testid={`rule-fold-${id}`}>
            <Icon name="chevron" size={12} className="fold-mark" /> {def.title}
          </button>
        </Title>
        {also && <span className="muted small">{also}</span>}
        <Stands id={id} ctx={ctx} testId={`rule-count-${id}`} />
      </div>
      <div id={`${uid}-body`} className="rule-body" hidden={!open} onFocus={(e) => (inBody.current = !e.target.closest(".findings"))} onBlur={() => (inBody.current = false)}>
        {seen.current && <Body id={id} level={level} ctx={ctx} heading={heading} />}
      </div>
    </li>
  );
}

function Severity({ severity }: { severity: FindingSeverity }) {
  const colours = useColours();
  return (
    <span className="finding-severity">
      <span className="dot" style={{ background: colours.severity[severity] }} />
      {SEVERITY_WORD[severity]}
    </span>
  );
}

function Body({ id, level, ctx, heading }: { id: RuleId; level: 3 | 4; ctx: Ctx; heading: RefObject<HTMLHeadingElement | null> }) {
  const def = ruleDef(id);
  const st = ruleState(ctx.settings, id);
  const uid = useId();
  const { data } = ctx.findings;
  const count = ctx.counts?.get(id) ?? NO_COUNT;
  const [listed, setListed] = useState(false);
  // Kept once it was shown, as the rule itself is.
  const wasListed = useRef(false);
  if (listed) wasListed.current = true;
  const list = useMemo(() => (data ? ofRule(data, id) : null), [data, id]);
  const anything = count.open + count.acknowledged + count.stale > 0;
  return (
    <>
      <p>
        {def.means} {def.explain}
      </p>
      <dl className="rule-facts">
        <dt>On or off</dt>
        <dd data-testid={`rule-why-${id}`}>{whyText(ctx.settings, id)}</dd>
        {st.on && !isChecking(ctx, id) && count.notChecked.length > 0 && (
          <>
            <dt>{anything ? "Not all checked" : "Not checked"}</dt>
            <dd data-testid={`rule-not-checked-${id}`}>
              {count.notChecked.map((reason, i) => (
                <p key={i}>{reason}</p>
              ))}
            </dd>
          </>
        )}
        <dt id={`${uid}-severity`}>How serious</dt>
        <dd>
          {ctx.can && canChangeSeverity(id) ? (
            <>
              <select
                value={st.severity}
                onChange={(e) => {
                  const to = e.target.value as FindingSeverity;
                  void ctx.change(id, chooseSeverity(id, to), `${def.title}: ${SEVERITY_WORD[to]}.${to === "error" ? ` ${PROBLEM_NOTE}` : ""}`);
                }}
                aria-label={`How serious: ${def.title}`}
                aria-describedby={`${uid}-problem`}
                data-testid={`rule-severity-${id}`}
              >
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {SEVERITY_WORD[s]}
                  </option>
                ))}
              </select>
              <p id={`${uid}-problem`} className="muted small">
                {PROBLEM_NOTE}
              </p>
            </>
          ) : (
            <span data-testid={`rule-severity-${id}`}>
              {SEVERITY_WORD[st.severity]}. {severityReason(id)}
            </span>
          )}
        </dd>
        <dt>How sure</dt>
        <dd>{CLASS_TEXT[def.class]}</dd>
        <dt>Reference</dt>
        <dd>
          <Notes id={id} ctx={ctx} />
        </dd>
        <dt>Name in dp check</dt>
        <dd>
          <code>{id}</code>
        </dd>
      </dl>
      {(def.params ?? []).map((p) => (
        <Limit
          key={p.id}
          p={p}
          value={st.params[p.id]!}
          can={ctx.can}
          tagGroups={ctx.tagGroups}
          testId={`rule-limit-${id}-${p.id}`}
          onSave={(v) => ctx.limit(id, p, v)}
          onRefused={() => ctx.unfold(id)}
        />
      ))}
      <div className="finding-actions">
        {st.on && (anything || listed) && (
          <button
            className="small"
            aria-expanded={listed}
            aria-controls={listed ? `${uid}-list` : undefined}
            onClick={() => setListed(!listed)}
            aria-label={`${listed ? "Hide" : "Show"} findings: ${def.title}`}
            data-testid={`rule-list-${id}`}
          >
            {listed ? "Hide findings" : "Show findings"}
          </button>
        )}
        {ctx.can && isChanged(ctx.settings, id) && (
          <button
            className="small"
            onClick={() => void ctx.change(id, null, `${def.title} is back to dp's own settings.`, true)}
            aria-label={`Back to the default: ${def.title}`}
            data-testid={`rule-default-${id}`}
          >
            Back to the default
          </button>
        )}
      </div>
      {list && wasListed.current && (
        // Off, it finds nothing: an empty list would read as a clean one.
        <div id={`${uid}-list`} hidden={!listed || !st.on}>
          <FindingsList
            {...list}
            can={ctx.findings.can && ctx.can}
            {...ctx.targets}
            onOpenFile={ctx.onOpenFile}
            onAcknowledge={ctx.findings.acknowledge}
            onClear={ctx.findings.clear}
            mark={ctx.mark}
            noAcknowledge={ctx.noAcknowledge}
            guardScope="page:rules"
            fallbackFocus={heading}
            level={level === 3 ? 4 : 5}
            oneRule
            all={data ?? undefined}
          />
        </div>
      )}
    </>
  );
}

/** The reference notes about a rule, or that there are none. */
function Notes({ id, ctx }: { id: RuleId; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const { list, of, addStarters } = ctx.notes;
  const found = of(id);
  if (!list) return <span className="muted">Reference notes are not loaded.</span>;
  if (found.length)
    return (
      <>
        {found.map((n, i) => (
          <span key={n.slug}>
            {i > 0 && ", "}
            <button className="link" onClick={() => ctx.onOpenNote(n.slug)} title="Open the reference note" data-testid={`rule-note-${n.slug}`}>
              {n.title}
            </button>
          </span>
        ))}
      </>
    );
  return (
    <>
      <span className="muted">No note about this yet.</span>{" "}
      {ctx.canNote && startersHelp(list, id) && (
        <button
          className="small"
          aria-busy={busy}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            void addStarters().then(() => setBusy(false));
          }}
          data-testid={`rule-starters-${id}`}
        >
          Add starter entries
        </button>
      )}
    </>
  );
}

/** One limit: saved when the field is left or on Enter; what does not fit is said at the field and stays there. */
function Limit({
  p,
  value,
  can,
  tagGroups,
  testId,
  onSave,
  onRefused,
}: {
  p: RuleParam;
  value: RuleParamValue;
  can: boolean;
  tagGroups: readonly string[];
  testId: string;
  onSave(value: RuleParamValue): Promise<string | null>;
  /** What was typed was not saved, and the field says why. */
  onRefused(): void;
}) {
  const id = useId();
  const shown = limitText(value);
  /** What is being typed; null while the field shows the stored value. */
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The text that is on its way to the server. */
  const [saving, setSaving] = useState<string | null>(null);
  const busy = useRef(false);
  /** What was entered or left while another text was on its way: saved after it. */
  const next = useRef<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const { savedHere, setSavedHere, left } = useSavedHere(field);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const reset = () => {
    next.current = null;
    setText(null);
    setProblem(null);
  };
  const unsaved = text !== null && text !== shown && text !== saving;
  useUnsavedGuard(unsaved, { scope: "page:rules", message: `The limit “${p.label}” is not saved.`, fix: "Correct it, or press Escape in its field.", onDiscard: reset });
  if (!can)
    return (
      <p data-testid={testId}>
        {limitSaid(p, value)}. <span className="muted small">{p.hint}</span>
      </p>
    );

  const save = async (raw: string) => {
    if (busy.current) return void (next.current = raw);
    busy.current = true;
    let stored = value;
    for (let now: string | null = raw; now !== null; now = next.current) {
      next.current = null;
      const sent: string = now;
      const got = readLimit(p, sent);
      if ("problem" in got) {
        setProblem(got.problem);
        continue;
      }
      setProblem(null);
      // Before it is sent: the browser drops what is selected with it, and the person can type on meanwhile.
      if (field.current?.value === sent) forgetTyped(field.current);
      let refused: string | null = null;
      if (!sameLimit(got.value, stored)) {
        setSaving(sent);
        refused = await onSave(got.value);
        if (refused === null) stored = got.value;
        // The page was left meanwhile: the field that would say it is gone.
        if (!live.current) return void (refused && notify.error(refused));
        setSaving(null);
        setProblem(refused);
        if (refused !== null) {
          setSavedHere(false);
          onRefused();
        }
      }
      // What was typed on while it was being saved stays, until the field is left.
      if (refused === null) setText((t) => (t === sent ? null : t));
    }
    busy.current = false;
  };
  /** Enter, or the field is left. */
  const enter = (raw: string) => {
    const got = readLimit(p, raw);
    if (!("problem" in got) && !sameLimit(got.value, value)) setSavedHere(true);
    void save(raw);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && text !== null && p.kind !== "tagGroup") {
      e.preventDefault();
      enter(text);
    } else if (e.key === "Escape" && text !== null) {
      // The field's own: the page stays.
      e.preventDefault();
      e.stopPropagation();
      reset();
    }
  };
  const describedBy = `${id}-hint${problem ? ` ${id}-problem` : ""}`;
  const common = { id, "aria-describedby": describedBy, "aria-invalid": problem !== null, "data-testid": testId };
  return (
    <div className="field rule-limit" data-typing={text !== null || undefined}>
      <label htmlFor={id}>{p.label}</label>
      {p.kind === "tagGroup" ? (
        <select
          {...common}
          value={text ?? shown}
          onChange={(e) => {
            setText(e.target.value);
            void save(e.target.value);
          }}
          onKeyDown={onKey}
        >
          <option value="">None chosen</option>
          {[...new Set([shown, text ?? ""])]
            .filter((g) => g !== "" && !tagGroups.includes(g))
            .map((g) => (
              <option key={g} value={g}>
                {g} (not in this model)
              </option>
            ))}
          {tagGroups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          ref={field}
          {...(p.kind === "number" ? { type: "number", min: p.min, max: p.max, step: 1 } : { type: "text", autoComplete: "off" })}
          value={text ?? shown}
          // Read by the Ctrl/Cmd+S listener (common/saveShortcut.ts), which saves such a field as leaving it does.
          data-unsaved={unsaved ? "true" : undefined}
          // Then Ctrl/Cmd+Z takes that save back.
          data-saved={savedHere && (text === null || text === saving) ? "true" : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== null) enter(text);
            left();
          }}
          onKeyDown={onKey}
        />
      )}
      <span id={`${id}-hint`} className="muted small">
        {p.hint} {limitRange(p, tagGroups.length)}
      </span>
      {problem && (
        <span id={`${id}-problem`} className="error-text small" role="alert" data-testid={`${testId}-problem`}>
          {problem}
        </span>
      )}
    </div>
  );
}
