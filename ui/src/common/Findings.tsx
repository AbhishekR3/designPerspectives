/**
 * The list of findings (MOD-19): open ones by severity, a rule with many of them as one block that folds, then the acknowledged
 * ones, the acknowledgements with no finding, and the checks that did not run. It takes its data and what it can do as props, and
 * knows nothing of the page around it: the Findings page shows all of them, the Rules page those of one rule. All text is shown as
 * plain text.
 */

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { isRuleId, ruleDef } from "../../../src/shared/rules";
import { useColours } from "../hooks/useTheme";
import { SEVERITY_PLURAL, SEVERITY_WORD, groupFindings, leftText, withKept, type Listed, type RuleBlock } from "./findingsText";
import { ruleTitle } from "./rulesText";
import { confirmDialog } from "./dialogs";
import { Icon } from "./icons";
import { isExport } from "../exportMode";
import { useUnsavedGuard } from "./useUnsavedGuard";
import type { GuardScope } from "./unsavedRegistry";
import { ACK_REASON_MAX, type Finding, type FindingEvidence, type FindingsResponse, type ObjectTarget, type StaleAcknowledgement } from "../types";

/** Rules whose evidence names a file that is there, so that it can be opened. */
const OPENABLE = new Set(["key-code/name-missing", "key-code/outside-paths", "code/unmapped"]);

export interface FindingsListProps extends FindingsResponse {
  /** Whether findings can be acknowledged and acknowledgements cleared. */
  can: boolean;
  targetName(target: ObjectTarget): string;
  /** An element's name, or null when this version of the model does not have it. */
  elementName(id: string): string | null;
  /** How to show what a target names; null when there is nothing to go to. */
  reveal(target: ObjectTarget): (() => void) | null;
  onOpenFile?(path: string, lines?: { from: number; to: number }): void;
  onAcknowledge(finding: string, reason: string): Promise<boolean>;
  onClear(finding: string): Promise<boolean>;
  /** How to mark as checked what a finding is about (a contract, Wave 13); null when there is nothing to mark for it. */
  mark?(finding: string): (() => Promise<boolean>) | null;
  /** Findings that this person cannot acknowledge. */
  noAcknowledge?(rule: string): boolean;
  /** Scroll to this finding and give it the focus (a notice of the bell); `seq` tells one request from the next. */
  show?: { id: string; seq: number } | null;
  /** The finding of `show` has the focus: the request is used up, so that the page does not go to it again. */
  onShown?(): void;
  /** Where the reason form lives, for the unsaved-changes question. */
  guardScope: GuardScope;
  /** Focused when the section that was worked in is gone. */
  fallbackFocus: RefObject<HTMLElement | null>;
  /** The level of a section's heading, 2 on a page that holds only this list; what is in a section has the levels below it. */
  level?: 2 | 3 | 4 | 5;
  /** The list is about one rule, which the page names already: no row names it, and nothing folds. */
  oneRule?: boolean;
  /** All findings, when this list is only a part of them: the number said after a change is about all. */
  all?: Listed;
  /** Show a rule on the Rules page; absent where there is none (a static export). */
  onOpenRule?(rule: string): void;
  /** The reference notes about a rule, and opening one. */
  notesOf?(rule: string): readonly { slug: string; title: string }[];
  onOpenNote?(slug: string): void;
}

type SectionKey = "error" | "warning" | "info" | "acknowledged" | "stale";
type HeadingTag = "h2" | "h3" | "h4" | "h5" | "h6";
const heading = (level: number) => `h${Math.min(level, 6)}` as HeadingTag;

/** Where a row was when it was worked on: in a section, in the block of a rule or among the others, and the how-manieth. */
interface Place {
  section: SectionKey;
  rule: string | null;
  index: number;
}

const when = (a: { by?: string; date: string }) => `Acknowledged${a.by ? ` by ${a.by}` : ""} on ${a.date}`;

function Target({ target, p }: { target: ObjectTarget; p: FindingsListProps }) {
  const go = p.reveal(target);
  const name = p.targetName(target);
  return (
    <div className="finding-target">
      {go ? (
        <button
          className="chip link-chip"
          onClick={go}
          title={target.type === "diagram" ? "Open the diagram" : "Show on the diagram"}
          data-testid={`finding-target-${target.type === "project" ? "project" : target.id}`}
        >
          {name}
        </button>
      ) : (
        <span className="muted small">{name}</span>
      )}
    </div>
  );
}

function Evidence({ f, p }: { f: Finding; p: FindingsListProps }) {
  // Nothing said twice: not the object the finding is already about (unless a row names another element: then a row without
  // its name would read as being about that other one), and no entry that repeats another.
  const isTarget = (id: string) => f.target.type === "element" && f.target.id === id;
  const seen = new Set<string>();
  const rows = f.evidence
    .map((e): FindingEvidence => (e.element !== undefined && isTarget(e.element) && !f.evidence.some((o) => o.element !== undefined && !isTarget(o.element)) ? { ...e, element: undefined } : e))
    .filter((e) => {
      const key = JSON.stringify(e);
      if (key === "{}" || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (!rows.length) return null;
  const open = OPENABLE.has(f.rule) ? p.onOpenFile : undefined;
  return (
    <ul className="finding-evidence" role="list" aria-label="Evidence">
      {rows.map((e, i) => {
        const at = e.lines ? (e.lines.from === e.lines.to ? `:${e.lines.from}` : `:${e.lines.from}-${e.lines.to}`) : "";
        const element = e.element === undefined ? null : p.elementName(e.element);
        const go = e.element === undefined ? null : p.reveal({ type: "element", id: e.element });
        return (
          <li key={i}>
            {e.path !== undefined &&
              (open ? (
                <button className="link" onClick={() => open(e.path!, e.lines)} title="Open the file">
                  {e.path}
                  {at}
                </button>
              ) : (
                <code>
                  {e.path}
                  {at}
                </code>
              ))}
            {e.element !== undefined &&
              (go ? (
                <button className="chip link-chip" onClick={go} title="Show on the diagram">
                  {element ?? e.element}
                </button>
              ) : (
                <span>{element ?? e.element}</span>
              ))}
            {e.fact !== undefined && <span className="finding-fact">{e.fact}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** The rule of a finding in words, as a link to it where there is a Rules page, and the reference notes about it. `named` false: the block's heading has the words. */
function RuleLinks({ rule, p, named = true }: { rule: string; p: FindingsListProps; named?: boolean }) {
  const title = ruleTitle(rule);
  const open = p.onOpenRule && isRuleId(rule) ? p.onOpenRule : undefined;
  const notes = p.onOpenNote ? (p.notesOf?.(rule) ?? []) : [];
  return (
    <span className="finding-rule muted small" data-testid={`finding-rule-${rule}`}>
      {!named ? (
        open && (
          <button className="link small" onClick={() => open(rule)} title={`${rule}: show it on the Rules page`} aria-label={`Show rule: ${title}`}>
            Show rule
          </button>
        )
      ) : open ? (
        <span>
          Rule:{" "}
          <button className="link small" onClick={() => open(rule)} title={`${rule}: show it on the Rules page`} aria-label={`Rule: ${title}`}>
            {title}
          </button>
        </span>
      ) : (
        <span title={rule}>Rule: {title}</span>
      )}
      {notes.map((n) => (
        <span key={n.slug}>
          Note:{" "}
          <button className="link small" onClick={() => p.onOpenNote!(n.slug)} title="Open the reference note">
            {n.title}
          </button>
        </span>
      ))}
    </span>
  );
}

/** The one open form: why a finding is fine. */
function ReasonForm({
  scope,
  about,
  typed,
  onSave,
  onCancel,
  leave,
}: {
  scope: GuardScope;
  /** The finding in words, for the field's description. */
  about: string;
  /** What was typed, kept outside: the row can move into the block of its rule, and is a new one then. */
  typed: RefObject<string>;
  onSave(reason: string): Promise<unknown>;
  onCancel(): void;
  /** Set to this form's question before it is closed, for the list to ask when another form is opened. */
  leave: RefObject<(() => Promise<boolean>) | null>;
}) {
  const [text, setText] = useState(typed.current);
  typed.current = text;
  const [busy, setBusy] = useState(false);
  const id = useId();
  const confirmLeave = useUnsavedGuard(text.trim() !== "", { scope, message: "The reason is not saved.", onDiscard: onCancel });
  leave.current = confirmLeave;
  useEffect(
    () => () => {
      leave.current = null;
    },
    [leave],
  );
  const cancel = async () => {
    if (await confirmLeave()) onCancel();
  };
  const save = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    await onSave(text.trim());
    setBusy(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      // The form's own: the page around it stays.
      e.preventDefault();
      e.stopPropagation();
      void cancel();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void save();
    }
  };
  return (
    <form
      className="finding-form"
      aria-label={`Acknowledge: ${about}`}
      onKeyDown={onKey}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor={id}>Why is this fine?</label>
      <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} rows={3} required maxLength={ACK_REASON_MAX} autoFocus aria-describedby={`${id}-hint`} data-testid="finding-reason" />
      <span id={`${id}-hint`} className="muted small">
        Kept in the model with your name and the date. It shows in dp diff and in drafts.
      </span>
      <div className="finding-actions">
        <button type="submit" className="primary small" disabled={!text.trim()} aria-busy={busy} data-testid="finding-save">
          Save
        </button>
        <button type="button" className="small" onClick={() => void cancel()} data-testid="finding-cancel">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The rows of a section, or those of one rule in it. */
const rowsOf = (section: HTMLElement | null | undefined, rule: string | null): HTMLElement[] =>
  [...(section?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].filter((r) => rule === null || r.dataset.rule === rule);

/** The findings the answer does not hold. */
function More({ n, rule }: { n: number; rule: string }) {
  return (
    <p className="muted small" data-testid={`finding-more-${rule}`}>
      and {n} more
      {isExport() ? (
        ", not listed in this snapshot."
      ) : (
        <>
          : <code>dp check --json</code> lists them all.
        </>
      )}
    </p>
  );
}

export function FindingsList(p: FindingsListProps) {
  const { stale, notChecked, can, oneRule = false } = p;
  const colours = useColours();
  const level = p.level ?? 2;
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<string | null>(null);
  const typed = useRef("");
  /** The finding of the open form as it was last seen. */
  const worked = useRef<Finding | null>(null);
  worked.current = form === null ? null : (p.findings.find((f) => f.id === form) ?? worked.current);
  const { findings, more } = withKept({ findings: p.findings, more: p.more }, worked.current);
  const { open, acknowledged } = groupFindings({ findings, more });
  /** The blocks a person opened or closed, by severity and rule. */
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const leaveForm = useRef<(() => Promise<boolean>) | null>(null);
  // After Save or Clear the row moves to another section: the focus goes to the row that took its place, and it is said.
  const [done, setDone] = useState<(Place & { what: string }) | null>(null);
  const [said, setSaid] = useState("");
  const latest = useRef<Listed>({ findings });
  latest.current = p.all ?? { findings, more };
  // The finding of the open form is gone or acknowledged (the page was loaded again): so is its form.
  if (form !== null && !findings.some((f) => f.id === form && !f.acknowledged)) setForm(null);
  useEffect(() => {
    if (!done) return;
    const section = root.current?.querySelector<HTMLElement>(`[data-section="${done.section}"]`);
    // The block of a rule is gone once few of its findings are left: they are rows among the others then.
    const rows = rowsOf(section, done.rule);
    const row = rows[Math.min(done.index, rows.length - 1)];
    const to = row?.querySelector<HTMLElement>("[data-act]") ?? section?.querySelector<HTMLElement>("[data-heading]") ?? p.fallbackFocus.current;
    to?.focus();
    setSaid(`${done.what} ${leftText(latest.current)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each action
  }, [done]);

  // A finding asked for: its block opens, and once its row is there it gets the focus. Once for each request.
  const shownSeq = useRef(0);
  useEffect(() => {
    const show = p.show;
    if (!show || shownSeq.current === show.seq) return;
    const block = open.flatMap((g) => g.blocks.map((b) => ({ key: `${g.severity} ${b.rule}`, b }))).find((x) => x.b.findings.some((f) => f.id === show.id));
    if (block && folds[block.key] !== true) return setFolds((x) => ({ ...x, [block.key]: true }));
    const row = root.current?.querySelector<HTMLElement>(`[data-testid="finding-${CSS.escape(show.id)}"]`);
    // Not in this answer yet (it may be on its way), or not listed: the page's heading keeps the focus.
    if (!row) return;
    shownSeq.current = show.seq;
    // After the page has taken the focus to its heading.
    window.setTimeout(() => {
      row.scrollIntoView({ block: "center" });
      row.focus({ preventScroll: true });
      p.onShown?.();
    }, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each request
  }, [p.show, open, folds]);
  const markChecked = async (id: string, run: () => Promise<boolean>, section: SectionKey) => {
    const place = placeOf(`finding-${id}`, section);
    setSaid("");
    if (await run()) setDone({ what: "Marked as checked.", ...place });
  };

  const openForm = async (id: string) => {
    if (form && form !== id && leaveForm.current && !(await leaveForm.current())) return;
    typed.current = "";
    setForm(id);
  };
  const closeForm = (id: string) => {
    setForm(null);
    // Back to the button that opened it, once it is there again.
    window.setTimeout(() => root.current?.querySelector<HTMLElement>(`[data-testid="finding-ack-${CSS.escape(id)}"]`)?.focus(), 0);
  };
  /** Where a row is now, read before it moves. */
  const placeOf = (testId: string, section: SectionKey): Place => {
    const row = root.current?.querySelector<HTMLElement>(`[data-testid="${CSS.escape(testId)}"]`);
    const rule = row?.closest<HTMLElement>("[data-block]")?.dataset.block ?? null;
    return { section, rule, index: row ? rowsOf(row.closest<HTMLElement>("[data-section]"), rule).indexOf(row) : 0 };
  };
  const acknowledge = async (id: string, reason: string, section: SectionKey) => {
    const place = placeOf(`finding-${id}`, section);
    // Emptied first: the same sentence twice in a row would not be read the second time.
    setSaid("");
    if (!(await p.onAcknowledge(id, reason))) return;
    setForm(null);
    setDone({ what: "Acknowledged.", ...place });
  };
  const clear = async (id: string, section: SectionKey) => {
    const yes = await confirmDialog({ title: "Clear this acknowledgement?", message: "The reason is removed from the model. You can undo it.", confirmLabel: "Clear", danger: true });
    if (!yes) return;
    const place = placeOf(section === "stale" ? `finding-stale-${id}` : `finding-${id}`, section);
    setSaid("");
    if (await p.onClear(id)) setDone({ what: "Acknowledgement cleared.", ...place });
  };

  /** `inBlock`: the block names the rule, and its heading stands between the section's and the row's. */
  const row = (f: Finding, section: SectionKey, inBlock = false) => {
    const about = `${f.title} (${p.targetName(f.target)})`;
    const Title = heading(level + (inBlock ? 2 : 1));
    const marking = section === "acknowledged" ? null : (p.mark?.(f.id) ?? null);
    return (
      <li key={f.id} className="finding" data-row data-rule={f.rule} data-part={f.id} data-testid={`finding-${f.id}`} tabIndex={-1}>
        <div className="finding-head">
          <span className="finding-severity">
            <span className="dot" style={{ background: colours.severity[f.severity] }} />
            {SEVERITY_WORD[f.severity]}
          </span>
          <Title className="finding-title">{f.title}</Title>
        </div>
        <Target target={f.target} p={p} />
        <p className="finding-detail">{f.detail}</p>
        <Evidence f={f} p={p} />
        {!!f.couldNotCheck?.length && (
          <div className="finding-unseen">
            <span className="muted small">What dp could not see</span>
            <ul role="list">
              {f.couldNotCheck.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        {f.acknowledged && (
          <div className="finding-ack">
            <span className="muted small">{when(f.acknowledged)}</span>
            <p className="finding-reason" data-part="reason">
              {f.acknowledged.reason}
            </p>
          </div>
        )}
        <div className="finding-foot">
          {form === f.id && can && !f.acknowledged ? (
            <ReasonForm scope={p.guardScope} about={about} typed={typed} onSave={(reason) => acknowledge(f.id, reason, section)} onCancel={() => closeForm(f.id)} leave={leaveForm} />
          ) : (
            <div className="finding-actions">
              {f.severity === "error" && <span className="muted small">Has to be fixed.</span>}
              {marking && (
                <button className="small" data-act onClick={() => void markChecked(f.id, marking, section)} aria-label={`Mark as checked: ${about}`} data-testid={`finding-mark-${f.id}`}>
                  Mark as checked
                </button>
              )}
              {can && f.severity !== "error" && !f.acknowledged && !p.noAcknowledge?.(f.rule) && (
                <button className="small" data-act onClick={() => void openForm(f.id)} aria-label={`Acknowledge: ${about}`} data-testid={`finding-ack-${f.id}`}>
                  Acknowledge
                </button>
              )}
              {can && f.acknowledged && (
                <button className="small" data-act onClick={() => void clear(f.id, section)} aria-label={`Clear the acknowledgement: ${about}`} data-testid={`finding-clear-${f.id}`}>
                  Clear
                </button>
              )}
              {!oneRule && !inBlock && (
                <>
                  <span className="grow" />
                  <RuleLinks rule={f.rule} p={p} />
                </>
              )}
            </div>
          )}
        </div>
      </li>
    );
  };

  /** Fold or unfold a block. A reason being written in it is asked about first. */
  const fold = async (key: string, b: RuleBlock, isOpen: boolean) => {
    if (isOpen && form !== null && b.findings.some((f) => f.id === form)) {
      if (leaveForm.current && !(await leaveForm.current())) return;
      setForm(null);
    }
    setFolds((x) => ({ ...x, [key]: !isOpen }));
  };
  const block = (b: RuleBlock, section: SectionKey) => {
    const key = `${section} ${b.rule}`;
    // The row with the open form stays in sight, also when it has just become one of a block.
    const isOpen = b.findings.some((f) => f.id === form) || (folds[key] ?? !b.closed);
    const Title = heading(level + 1);
    const id = `${uid}-${section}-${b.rule}`;
    return (
      <li key={b.rule} className="finding-block" data-block={b.rule} data-testid={`finding-block-${b.rule}`}>
        <div className="finding-block-head">
          <Title className="finding-title">
            <button className="ghost fold" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} onClick={() => void fold(key, b, isOpen)} data-testid={`finding-fold-${b.rule}`}>
              <Icon name="chevron" size={12} className="fold-mark" /> {ruleTitle(b.rule)} <span className="muted">({b.count})</span>
            </button>
          </Title>
          <span className="grow" />
          <RuleLinks rule={b.rule} p={p} named={false} />
        </div>
        {isRuleId(b.rule) && <p className="muted small">{ruleDef(b.rule).means}</p>}
        {isOpen && (
          <div id={id}>
            <ul role="list">{b.findings.map((f) => row(f, section, true))}</ul>
            {b.more > 0 && <More n={b.more} rule={b.rule} />}
          </div>
        )}
      </li>
    );
  };

  const staleRow = (a: StaleAcknowledgement) => (
    <li key={a.finding} className="finding" data-row data-rule={a.rule} data-part={a.finding} data-testid={`finding-stale-${a.finding}`}>
      <Target target={a.target} p={p} />
      <div className="finding-ack">
        <span className="muted small">{when(a)}</span>
        <p className="finding-reason" data-part="reason">
          {a.reason}
        </p>
      </div>
      <div className="finding-actions">
        {can && (
          <button
            className="small"
            data-act
            onClick={() => void clear(a.finding, "stale")}
            aria-label={`Clear the acknowledgement: ${ruleTitle(a.rule)} (${p.targetName(a.target)})`}
            data-testid={`finding-clear-${a.finding}`}
          >
            Clear
          </button>
        )}
        {!oneRule && (
          <>
            <span className="grow" />
            <RuleLinks rule={a.rule} p={p} />
          </>
        )}
      </div>
    </li>
  );

  const SectionTitle = heading(level);
  const section = (key: SectionKey | "not-checked", title: string, count: number, body: React.ReactNode) => (
    <section key={key} className="findings-group" data-section={key} aria-labelledby={`${uid}-${key}`} data-testid={`findings-group-${key}`}>
      <SectionTitle id={`${uid}-${key}`} className="findings-heading" tabIndex={-1} data-heading>
        {title} <span className="muted">{count}</span>
      </SectionTitle>
      {body}
    </section>
  );

  return (
    <div ref={root} className="findings" data-spot="findings" data-testid="findings">
      <p className="visually-hidden" role="status" data-testid="findings-said">
        {said}
      </p>
      {findings.length === 0 && !open.length && (
        <p data-testid="findings-none">
          {notChecked.length ? "Nothing was found, but not everything was checked: see “Not checked”." : "Nothing found: every rule that is on was checked, and nothing needs a look."}
        </p>
      )}
      {open.map((g) =>
        section(
          g.severity,
          SEVERITY_PLURAL[g.severity],
          g.count,
          oneRule ? (
            <>
              <ul role="list">{[...g.findings, ...g.blocks.flatMap((b) => b.findings)].map((f) => row(f, g.severity))}</ul>
              {g.blocks.map((b) => b.more > 0 && <More key={b.rule} n={b.more} rule={b.rule} />)}
            </>
          ) : (
            <ul role="list">
              {g.findings.map((f) => row(f, g.severity))}
              {g.blocks.map((b) => block(b, g.severity))}
            </ul>
          ),
        ),
      )}
      {acknowledged.length > 0 && section("acknowledged", "Acknowledged", acknowledged.length, <ul role="list">{acknowledged.map((f) => row(f, "acknowledged"))}</ul>)}
      {stale.length > 0 &&
        section(
          "stale",
          "Acknowledgements with no finding",
          stale.length,
          <>
            <p className="muted small">What was acknowledged was fixed or changed, so the acknowledgement does nothing.</p>
            <ul role="list">{stale.map(staleRow)}</ul>
          </>,
        )}
      {notChecked.length > 0 &&
        section(
          "not-checked",
          "Not checked",
          notChecked.length,
          <ul className="findings-unchecked" role="list">
            {notChecked.map((n, i) => (
              <li key={i}>{n.reason}</li>
            ))}
          </ul>,
        )}
    </div>
  );
}
