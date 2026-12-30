/**
 * A decision as a document (REC-04): its number, a large title and its status, then the text, with its facts and its history from git at the
 * side. What a person may change opens where it stands, one part at a time (the fields are in `DecisionEditor.tsx`), and a save sends that part
 * alone. For everybody else, and in a static export, there is nothing to press but links.
 */

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { api, ApiError, madeIn, type MadeIn } from "../api";
import { AttachmentStrip } from "../common/Attachments";
import { CopyButton } from "../common/CopyButton";
import { DECISION_PARTS, changedMeanwhile, nextStatuses, partWhat, standsThere, willReplace, type DecisionPartId } from "../common/decisionText";
import { confirmDialog } from "../common/dialogs";
import { EmptyNote } from "../common/Empty";
import { isViolated } from "../common/followText";
import { Icon } from "../common/icons";
import { impactWords } from "../common/impactText";
import { useLocalFiles } from "../common/LocalFiles";
import { Markdown } from "../common/Markdown";
import { menuArrows } from "../common/menuArrows";
import { notify, run } from "../common/notify";
import { objectName } from "../common/objectName";
import { plural } from "../common/plural";
import { confirmScope } from "../common/unsavedRegistry";
import { useDismiss } from "../common/useDismiss";
import { isExport } from "../exportMode";
import { decisionFlags } from "../../../src/shared/decisionAlerts";
import {
  AboutPart,
  AlternativesPart,
  AssumptionsPart,
  AttachmentsPart,
  ImpactsPart,
  KindPart,
  LinePart,
  LinksPart,
  ReplacesPart,
  TagsPart,
  TextPart,
  TriggersPart,
  type DecisionBody,
  type PartHost,
} from "./DecisionEditor";
import { DecisionHistory } from "./DecisionHistory";
import { FollowedSection, Violated, type Followed } from "./FollowedSection";
import { DECISION_KIND_INFO, DECISION_STATUS_LABEL, type AppState, type ChecklistItem, type Decision, type DecisionLink, type DecisionStatus } from "../types";

export function StatusBadge({ status }: { status: DecisionStatus }) {
  return <span className={`dec-status s-${status}`}>{DECISION_STATUS_LABEL[status]}</span>;
}

/** What each status means, where its name does not say it. */
const STATUS_NOTE: Partial<Record<DecisionStatus, string>> = { deprecated: "No longer applies, and nothing replaces it", superseded: "Another decision took its place" };

export interface DocumentProps {
  d: Decision;
  state: AppState;
  all: Decision[];
  items: ChecklistItem[] | null;
  followed: Followed;
  /** A person who may change every decision here. */
  canEdit: boolean;
  /** A person who may only propose, and this is their own proposed decision: its parts, and not its status. */
  mine: boolean;
  /** Put the focus on the first part that is not written yet, once. */
  focusEmpty: boolean;
  onFocused(): void;
  onOpenFile(path: string, lines?: { from: number; to: number }): void;
  onReveal(id: string): void;
  onSelect(id: string): void;
  onDelete(): void;
  onChecklistChanged(): void;
  /** The decision as it is stored now. */
  onFresh(d: Decision): void;
  mutate(fn: () => Promise<unknown>): Promise<boolean>;
  /** Load the model again as it is stored now. */
  refresh(): Promise<unknown>;
  opening: boolean;
  escapeRef: RefObject<(() => void) | null>;
}

/** What the parts of the document ask of it. */
interface Doc {
  d: Decision;
  /** The part whose fields are open. */
  open: DecisionPartId | null;
  /** This person may change the parts. */
  can: boolean;
  start(part: DecisionPartId): void;
  form(part: DecisionPartId): ReactNode;
}

/** The parts that are one text for a way that leads to it (`common/spot.ts`), by its name in the record. In the others each item has a mark of its own. */
const SPOTS: Partial<Record<DecisionPartId, string>> = {
  context: "context",
  decision: "decision",
  consequences: "consequences",
  impacts: "impacts",
  compliance: "compliance",
  alternatives: "alternatives",
  links: "links",
  triggers: "triggers",
  attachments: "attachments",
  deciders: "deciders",
  "applies-to": "appliesTo",
  tags: "tags",
};

const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function DecisionDocument(p: DocumentProps) {
  const { d, state, all, items, followed, mutate, onReveal, onSelect } = p;
  const [open, setOpen] = useState<DecisionPartId | null>(null);
  const can = p.canEdit || p.mine;
  const root = useRef<HTMLElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    // Another decision starts at its title, wherever the one before was left.
    root.current?.closest(".dec-detail")?.scrollTo(0, 0);
    return () => void (alive.current = false);
  }, []);
  const pending = useRef<Promise<boolean> | null>(null);

  // What had the focus goes away with the fields: it goes to the button that opened them, or to the one that adds the part when it is empty.
  const back = useRef<DecisionPartId | null>(null);
  useLayoutEffect(() => {
    if (open !== null || back.current === null) return;
    const at = (kind: string) => root.current?.querySelector<HTMLElement>(`[data-testid="decision-${kind}-${back.current}"]`);
    (at("change") ?? at("add"))?.focus();
    back.current = null;
  }, [open]);
  const { focusEmpty, onFocused } = p;
  useEffect(() => {
    if (!focusEmpty) return;
    const at = document.activeElement;
    if (!at || at === document.body || at.matches("h1")) root.current?.querySelector<HTMLElement>(".dec-part [data-add]")?.focus();
    onFocused();
  }, [focusEmpty, onFocused]);

  const start = async (part: DecisionPartId) => {
    // The part before is saved, or keeps its fields; a text that is typed there and has a Save button is asked about.
    if (pending.current && !(await pending.current)) return;
    if (!(await confirmScope("page:decisions"))) return root.current?.querySelector<HTMLElement>(".dec-fields :is(textarea, input, select)")?.focus();
    // A decision that is gone goes from the page before another part of it opens: what is typed there would go with it.
    await Promise.all([statusOnItsWay.current, ticks.current]);
    if (stale.current) catchUp();
    await catchingUp.current;
    if (alive.current) setOpen(part);
  };
  const openNow = useRef(open);
  openNow.current = open;
  /** The decision was gone, or not to be read, while a part was open: the page shows that once the part is closed. */
  const stale = useRef(false);
  const catchingUp = useRef<Promise<unknown>>(Promise.resolve());
  const { refresh } = p;
  const catchUp = () => {
    stale.current = false;
    setOpen(null);
    const load = async () => {
      // No answer: another reload took its place, and may not be through yet.
      for (let i = 0; i < 3 && alive.current && !(await refresh()); i++);
    };
    catchingUp.current = load().catch(() => undefined); // not to be reached: the next save says so
  };
  const close = (part: DecisionPartId, goBack: boolean) => {
    if (goBack) back.current = part;
    setOpen((now) => (now === part ? null : now));
    if (stale.current) catchUp();
  };

  const nameOf = (id: string) => items?.find((x) => x.id === id)?.text ?? objectName(state, id) ?? id;
  // A change belongs to the project and the version it was begun in: `at` is taken before the first wait, never after one.
  /** The decision as it is stored now; null when that cannot be asked (the save says why). While a part is open, one that is gone or cannot be read takes
   *  no change (false): a refused save would load the page again, and what is typed would go with it. */
  const stored = async (at: MadeIn, what: string): Promise<Decision | null | false> => {
    // A 404 can be about the draft or the project too.
    const now = await api.decision(d.id, at).catch((e: unknown) => (e instanceof ApiError && e.message === `No decision ${d.id}.` ? false : null));
    if (now && now.error === undefined) return now;
    if (now === null || openNow.current === null || !alive.current) return null;
    stale.current = true;
    notify.error(`${now ? `The file of decision ${d.id} cannot be read now: ${now.error}` : `Decision ${d.id} is not there any more`}. ${capital(what)} was not saved.`);
    return false;
  };
  /** Reads the decision again before a change, and asks when somebody else changed the same meanwhile. */
  const mayWrite = async (at: MadeIn, base: Decision, body: object, what: string, goOn: string): Promise<{ yes: boolean; now: Decision | null }> => {
    const now = await stored(at, what);
    if (now === false) return { yes: false, now: null };
    const changed = now ? changedMeanwhile(base, now, body) : [];
    if (!now || !changed.length) return { yes: true, now };
    const yes = await confirmDialog({
      title: "Save over another change?",
      message: `Somebody else changed ${what} of this decision meanwhile.`,
      lists: [{ title: "What is there now", items: standsThere(now, changed, nameOf) }],
      confirmLabel: "Save mine",
      cancelLabel: goOn,
      startOnCancel: true,
    });
    return { yes, now };
  };
  /** Sends a change, and shows what is stored then. */
  const write = async (at: MadeIn, fn: () => Promise<unknown>): Promise<boolean> => {
    if (!(await mutate(fn))) return false;
    // The list of the page is asked again too, and may come later: the old text would show in between.
    const now = await api.decision(d.id, at).catch(() => null);
    if (now && alive.current) p.onFresh(now);
    return true;
  };
  const save = async (at: MadeIn, part: DecisionPartId, base: RefObject<Decision>, body: DecisionBody): Promise<boolean> => {
    const { yes, now } = await mayWrite(at, base.current, body, partWhat(part, d), "Go on editing");
    if (!yes) {
      if (now) base.current = now;
      if (now && alive.current) p.onFresh(now);
      if (!alive.current) notify.error(`${capital(partWhat(part, d))} of decision ${d.id} was not saved.`);
      return false;
    }
    return write(at, () => api.updateDecision(d.id, body, at));
  };
  // Accept and Reject go away with the status they are for: the focus goes to the status.
  const pressedStatus = useRef(false);
  useEffect(() => {
    if (pressedStatus.current && document.activeElement === document.body) root.current?.querySelector<HTMLElement>('[data-testid="decision-status"]')?.focus();
    pressedStatus.current = false;
  }, [d.status]);
  const statusOnItsWay = useRef<Promise<unknown>>(Promise.resolve());
  const setStatus = (status: DecisionStatus) => void (statusOnItsWay.current = changeStatus(status));
  const changeStatus = async (status: DecisionStatus) => {
    const at = madeIn(state.model.ref);
    const { yes, now } = await mayWrite(at, d, { status }, "the status", "Leave it");
    if (yes) {
      pressedStatus.current = true;
      await write(at, () => api.setDecisionStatus(d.id, status, at));
    } else if (now && alive.current) p.onFresh(now);
  };
  // One tick after another, each on the list as it is stored then: a trigger that somebody else added meanwhile stays.
  const ticks = useRef<Promise<unknown>>(Promise.resolve());
  const tick = (i: number) => {
    const { text, alternative, met } = d.triggers[i]!;
    const made = madeIn(state.model.ref);
    ticks.current = ticks.current.then(async () => {
      const now = (await stored(made, "the tick")) ?? d;
      if (!now) return;
      const same = (t: Decision["triggers"][number] | undefined) => t?.text === text && t.alternative === alternative;
      const at = same(now.triggers[i]) ? i : now.triggers.findIndex(same);
      if (at < 0) {
        if (alive.current) p.onFresh(now);
        return notify.error(`Somebody else changed when to revisit decision ${d.id} meanwhile: “${text}” is not there any more.`);
      }
      if (now.triggers[at]!.met !== met) return alive.current && p.onFresh(now);
      await write(made, () => api.updateDecision(d.id, { triggers: now.triggers.map((t, j) => (j === at ? { ...t, met: !met } : t)) }, made));
    });
  };

  const form = (part: DecisionPartId): ReactNode => {
    const host: PartHost = {
      d,
      state,
      all,
      items: items ?? [],
      onChecklistChanged: p.onChecklistChanged,
      close,
      escapeRef: p.escapeRef,
      pending,
      at: () => madeIn(state.model.ref),
      save: (at, base, body) => save(at, part, base, body),
    };
    const at = { host, part };
    switch (part) {
      case "title":
        return <LinePart {...at} field="title" label="Title" />;
      case "kind":
        return <KindPart {...at} />;
      case "date":
        return <LinePart {...at} date field="date" label="Date" />;
      case "review-by":
        return <LinePart {...at} date field="reviewBy" label="Review by" />;
      case "decide-by":
        return <LinePart {...at} date field="decideBy" label="Decide by" />;
      case "expires":
        return <LinePart {...at} date field="expires" label="Expires" />;
      case "applies-to":
        return <LinePart {...at} field="appliesTo" label="Applies to" placeholder="e.g. every service that stores personal data" />;
      case "deciders":
        return <TagsPart {...at} field="deciders" label="Decided by" placeholder="Add a person or team…" />;
      case "tags":
        return <TagsPart {...at} field="tags" label="Tags" placeholder="Add a tag…" />;
      case "about":
        return <AboutPart {...at} />;
      case "replaces":
        return <ReplacesPart {...at} />;
      case "context":
        return <TextPart {...at} field="context" label="Context" placeholder="What is the situation, and what forces are at play?" />;
      case "decision":
        return (
          <TextPart
            {...at}
            field="decision"
            label={d.kind === "deferred" ? "Where it stands" : "Decision"}
            placeholder={d.kind === "deferred" ? "What is missing before this can be decided, and the current thinking." : d.kind === "policy" ? "The rule." : "What we chose."}
          />
        );
      case "alternatives":
        return <AlternativesPart {...at} />;
      case "consequences":
        return <TextPart {...at} field="consequences" label="Consequences" placeholder="What becomes easier, and what becomes harder?" />;
      case "impacts":
        return <ImpactsPart {...at} />;
      case "compliance":
        return <TextPart {...at} field="compliance" label="Compliance" placeholder="How is this decision checked? By hand, by a test, or by a rule of dp." />;
      case "assumptions":
        return <AssumptionsPart {...at} />;
      case "links":
        return <LinksPart {...at} />;
      case "attachments":
        return <AttachmentsPart {...at} />;
      case "triggers":
        return <TriggersPart {...at} />;
    }
  };
  const doc: Doc = { d, open, can, start: (part) => void start(part), form };

  const flags = decisionFlags(state.decisions.find((x) => x.id === d.id) ?? { ...d, triggers: { open: 0, met: d.triggers.filter((t) => t.met).length } }, state.today).filter((f) => f.tone === "warn");
  const violated = d.status === "accepted" && isViolated(followed.checks.get(d.id));
  const replaced = willReplace(d, all);
  const named = (id: string) => `${id} ${state.decisions.find((x) => x.id === id)?.title ?? ""}`.trim();
  const links = (ids: string[]) =>
    ids.map((id) => (
      <button key={id} type="button" className="link dec-ref" onClick={() => onSelect(id)}>
        {named(id)}
      </button>
    ));
  const attach = state.can?.attach || (d.attachments?.length ?? 0) > 0;
  const empty: Partial<Record<DecisionPartId, boolean>> = {
    alternatives: !d.alternatives.length,
    consequences: !d.consequences,
    impacts: !d.impacts.length && d.impactsRaw === undefined,
    compliance: !d.compliance,
    assumptions: !d.assumptions.length,
    links: !d.links.length,
    attachments: !d.attachments?.length,
    triggers: !d.triggers.length,
  };
  const offered = (Object.keys(empty) as DecisionPartId[]).filter((part) => empty[part] && part !== open && (part !== "attachments" || attach));

  return (
    <article className="dec-doc" ref={root} data-spot={`decision:${d.id}`} data-testid="decision-record">
      <div className="dec-main">
        <div className="dec-record-top">
          <span className="dec-num">{d.id}</span>
          {open !== "kind" && <Value doc={doc} part="kind" text={DECISION_KIND_INFO[d.kind].label} />}
          <span className="grow" />
          {p.canEdit && (
            <button className="small ghost icon" onClick={p.onDelete} title="Delete this decision" aria-label="Delete this decision" data-testid="decision-delete">
              <Icon name="trash" size={14} />
            </button>
          )}
          {p.mine && (
            <button className="small ghost" onClick={p.onDelete} title="Take this proposal back" data-testid="decision-delete">
              Withdraw
            </button>
          )}
        </div>
        {open === "kind" && form("kind")}
        {/* While its form is open the title is there for a screen reader only: the row is what leads to it then. */}
        <div className="dec-title-row" onClick={pressed(doc, "title")} data-part={open === "title" ? "title" : undefined}>
          <h2 className={`dec-title${open === "title" ? " visually-hidden" : ""}`} data-part={open === "title" ? undefined : "title"}>
            {d.title}
          </h2>
          {open === "title" ? form("title") : <Pencil doc={doc} part="title" />}
        </div>
        <div className="dec-state">
          {p.canEdit && !d.supersededBy.length ? <StatusMenu d={d} replaces={replaced.map(named)} onStatus={setStatus} /> : <StatusBadge status={d.status} />}
          {d.supersededBy.length > 0 && (
            <span className="dec-by">
              <span className="muted">by</span> {links(d.supersededBy)}
            </span>
          )}
          {p.canEdit && d.status === "proposed" && !d.supersededBy.length && (
            <>
              <button className="small" onClick={() => setStatus("accepted")} aria-describedby={replaced.length ? "dec-will-replace" : undefined} data-testid="decision-accept">
                <Icon name="check" size={14} /> Accept
              </button>
              <button className="small ghost" onClick={() => setStatus("rejected")} data-testid="decision-reject">
                Reject
              </button>
              {replaced.length > 0 && (
                <span className="muted small" id="dec-will-replace" data-testid="decision-will-replace">
                  Accepting marks {replaced.map(named).join(", ")} as superseded.
                </span>
              )}
            </>
          )}
          {violated && <Violated />}
          {flags.map((f) => (
            <span key={f.text} className="dec-flag">
              <Icon name="warning" size={12} /> {f.text}
            </span>
          ))}
        </div>

        <div className="dec-text">
          {d.extra
            .filter((s) => !s.heading)
            .map((s, i) => (
              <Prose key={i} text={s.body} part={`extra:${d.extra.indexOf(s)}`} />
            ))}
          <Part doc={doc} part="context" title="Context" text={d.context} />
          <Part doc={doc} part="decision" title={d.kind === "deferred" ? "Where it stands" : "Decision"} text={d.decision} />
          <Part doc={doc} part="alternatives" title={d.kind === "conditional" ? "What we would choose instead, and when" : "Alternatives considered"} empty={empty.alternatives}>
            <Alternatives d={d} />
          </Part>
          <Part doc={doc} part="consequences" title="Consequences" empty={empty.consequences}>
            <Prose text={d.consequences} />
          </Part>
          <Part doc={doc} part="impacts" title="Expected impact" empty={empty.impacts}>
            <p data-testid="decision-impacts">
              {d.impactsRaw === undefined ? (
                impactWords(d.impacts)
              ) : (
                <>
                  This cannot be read as a list: <code>{d.impactsRaw}</code>
                </>
              )}
            </p>
          </Part>
          <Part doc={doc} part="compliance" title="Compliance" empty={empty.compliance}>
            <Prose text={d.compliance} />
          </Part>
          {d.status === "accepted" && !isExport() && <FollowedSection d={d} state={state} canEdit={can} followed={followed} onReveal={onReveal} />}
          <Part doc={doc} part="assumptions" title="Assumptions" empty={empty.assumptions}>
            <Assumptions d={d} items={items} />
          </Part>
          <Part doc={doc} part="links" title="Links" empty={empty.links}>
            <Links links={d.links} onOpenFile={p.onOpenFile} />
          </Part>
          <Part doc={doc} part="attachments" title="Attachments" empty={empty.attachments}>
            <AttachmentStrip items={d.attachments} />
          </Part>
          <Part doc={doc} part="triggers" title="Revisit when" empty={empty.triggers}>
            <ul className="dec-triggers" role="list">
              {d.triggers.map((t, i) => (
                <li key={i} className={t.met ? "met" : ""} data-part={`triggers:${i}`}>
                  <label>
                    <input type="checkbox" checked={t.met} disabled={!can} onChange={() => tick(i)} data-testid={`decision-trigger-${i}`} />
                    <span>{t.text}</span>
                  </label>
                  {t.alternative && <span className="muted small"> → {t.alternative}</span>}
                </li>
              ))}
            </ul>
          </Part>
          {d.extra
            .filter((s) => s.heading)
            .map((s) => (
              <section key={s.heading} className="dec-part" data-part={`extra:${d.extra.indexOf(s)}`}>
                <h3>{s.heading}</h3>
                <Prose text={s.body} />
              </section>
            ))}
          {can && offered.length > 0 && <Offers doc={doc} parts={offered} />}
          <p className="muted small dec-file">
            <Icon name="file" size={12} /> architecture/decisions/{d.file}
          </p>
        </div>
      </div>
      <aside className="dec-side" aria-label="About this decision">
        <Facts doc={doc} state={state} links={links} onReveal={onReveal} />
        {!isExport() && <DecisionHistory key={d.file} d={d} state={state} opening={p.opening} />}
      </aside>
    </article>
  );
}

// ------------------------------------------------------------------ the parts of the text

/** A press on the text of a part opens it, but not one on a link or a button in it, nor the end of selecting text to copy it. */
const pressed = (doc: Doc, part: DecisionPartId) =>
  !doc.can || doc.open === part
    ? undefined
    : (e: MouseEvent<HTMLElement>) => {
        if (e.target instanceof Element && e.target.closest("a, button, input, label, select, textarea, summary, img")) return;
        if (window.getSelection()?.toString()) return;
        doc.start(part);
      };

/** The one stop of the keyboard that a part has for changing it: quiet until the part is pointed at. */
function Pencil({ doc, part }: { doc: Doc; part: DecisionPartId }) {
  if (!doc.can) return null;
  const label = `Change ${partWhat(part, doc.d)}`;
  return (
    <button type="button" className="ghost icon dec-pencil" onClick={() => doc.start(part)} aria-label={label} title={label} data-testid={`decision-change-${part}`}>
      <Icon name="edit" size={13} />
    </button>
  );
}

function AddPart({ doc, part, label }: { doc: Doc; part: DecisionPartId; label?: string }) {
  const what = `Add ${partWhat(part, doc.d)}`;
  return (
    <button type="button" className="add" onClick={() => doc.start(part)} aria-label={what} data-add data-testid={`decision-add-${part}`}>
      {label ? `+ ${label}` : what}
    </button>
  );
}

/**
 * A section of the text. The context and the decision itself (with `text`) are always there: empty they invite whoever may write them, and tell
 * everybody else. Any other part shows only once it holds something, or while its fields are open.
 */
function Part({ doc, part, title, text, empty = false, children }: { doc: Doc; part: DecisionPartId; title: string; text?: string; empty?: boolean; children?: ReactNode }) {
  const open = doc.open === part;
  if (empty && !open) return null;
  const written = text === undefined || !!text;
  return (
    <section className={`dec-part${open ? " open" : doc.can && written ? " can" : ""}`} data-part={SPOTS[part]}>
      <div className="dec-part-head">
        <h3>{title}</h3>
        {!open && written && <Pencil doc={doc} part={part} />}
      </div>
      {open ? (
        doc.form(part)
      ) : written ? (
        <div className="dec-part-text" onClick={pressed(doc, part)}>
          {text === undefined ? children : <Prose text={text} />}
        </div>
      ) : doc.can ? (
        <AddPart doc={doc} part={part} />
      ) : (
        <EmptyNote>Not written yet.</EmptyNote>
      )}
    </section>
  );
}

/** What is not there yet and can be added, in one quiet line. */
function Offers({ doc, parts }: { doc: Doc; parts: DecisionPartId[] }) {
  return (
    <div className="dec-offers" role="group" aria-label="Add to this decision">
      {parts.map((part) => {
        const { add } = DECISION_PARTS[part] as { add?: string };
        return <AddPart key={part} doc={doc} part={part} label={add} />;
      })}
    </div>
  );
}

function Prose({ text, part }: { text: string; part?: string }) {
  return <Markdown text={text} links className="dec-prose" part={part} />;
}

function Alternatives({ d }: { d: Decision }) {
  return (
    <div className="dec-alts">
      {d.alternatives.map((a, i) => (
        <div key={a.name} className="dec-alt" data-part={`alternatives:${i}`} data-testid="decision-alternative">
          <div className="dec-alt-name">{a.name}</div>
          {a.notes && <Prose text={a.notes} />}
          {a.whyNot && (
            <p>
              <span className="muted">Why not now: </span>
              {a.whyNot}
            </p>
          )}
          {a.wouldChooseIf.length > 0 && (
            <>
              <div className="muted">We would choose it if:</div>
              <ul>
                {a.wouldChooseIf.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/** The target of a link as shown: a code link keeps its lines. */
const linkTarget = (l: DecisionLink) => (l.kind === "code" && l.lines ? `${l.target}${l.lines.from === l.lines.to ? `:${l.lines.from}` : `:${l.lines.from}-${l.lines.to}`}` : l.target);

function Links({ links, onOpenFile }: { links: DecisionLink[]; onOpenFile(path: string, lines?: { from: number; to: number }): void }) {
  const { canOpen } = useLocalFiles();
  return (
    <ul className="dec-links" data-testid="decision-links">
      {links.map((l, i) => {
        // The target stands once: beside a title of its own, else in the title's place.
        const target = linkTarget(l);
        const named = l.title.trim() !== l.target && l.title.trim() !== target;
        return (
          <li key={i} data-kind={l.kind} data-part={`links:${i}`}>
            {l.kind === "web" && (
              <a href={l.target} target="_blank" rel="noopener noreferrer" data-testid={`decision-link-${i}`}>
                {named ? l.title : target}
              </a>
            )}
            {l.kind === "code" && (
              <button className="link" onClick={() => onOpenFile(l.target, l.lines)} title="Open the file in dp (read only)" data-testid={`decision-link-${i}`}>
                {named ? l.title : target}
              </button>
            )}
            {l.kind !== "local" && named && <span className="muted small dec-link-target"> {target}</span>}
            {l.kind === "local" && named && <span data-testid={`decision-link-${i}`}>{l.title} </span>}
            {l.kind === "local" && !l.pathRemoved && (
              <>
                <code className="small dec-link-path">{l.target}</code> <CopyButton text={l.target} label="Copy path" className="tiny" testId={`decision-link-copy-${i}`} />
                {canOpen && !isExport() && (
                  <button
                    type="button"
                    className="tiny"
                    onClick={() => void run(() => api.openLocal(l.target))}
                    aria-label={`Open ${l.title || l.target} in its app`}
                    data-testid={`decision-link-open-${i}`}
                  >
                    Open
                  </button>
                )}
              </>
            )}
            {l.kind === "local" && l.pathRemoved && (
              <span className="muted small dec-link-path" data-testid={`decision-link-name-${i}`} title="This snapshot keeps only the file name, not where the file is">
                {l.target} (file name only)
              </span>
            )}
            {l.note && <span className="muted"> — {l.note}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Assumptions({ d, items }: { d: Decision; items: ChecklistItem[] | null }) {
  // An export without the checklist (the default) answers with no item at all: that says nothing about the item cited here.
  if (isExport() && items?.length === 0)
    return (
      <p className="muted" data-testid="decision-assumptions">
        This decision rests on {plural(d.assumptions.length, "item")} of the checklist. No item of the checklist is part of this snapshot.
      </p>
    );
  return (
    <div className="dec-assumptions" data-testid="decision-assumptions">
      {d.assumptions.map((id) => {
        const item = items?.find((x) => x.id === id);
        const wrong = d.assumptionsWrong?.includes(id) || item?.status === "wrong";
        return (
          <span key={id} className={`chip dec-assumption${wrong ? " wrong" : ""}`} data-testid={`decision-assumption-${id}`}>
            {item ? item.text : items ? <em>Not in the checklist</em> : id}
            {wrong && (
              <strong className="dec-wrong">
                <Icon name="warning" size={12} /> Marked wrong
              </strong>
            )}
          </span>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ the side: the facts

/** A short text that is a button for whoever may change it. */
function Value({ doc, part, text }: { doc: Doc; part: DecisionPartId; text: ReactNode }) {
  if (!doc.can) return <span>{text}</span>;
  return (
    <button type="button" className="dec-value" onClick={() => doc.start(part)} data-testid={`decision-change-${part}`}>
      <span className="visually-hidden">Change {partWhat(part, doc.d)}: </span>
      {text}
    </button>
  );
}

function Facts({ doc, state, links, onReveal }: { doc: Doc; state: AppState; links(ids: string[]): ReactNode; onReveal(id: string): void }) {
  const { d, can, open } = doc;
  /** A row: its text, or its fields, or a button to add what the kind of the decision asks for (`asked`). Null while it is empty. `beside`: it holds links. */
  const row = (part: DecisionPartId, label: string, text: ReactNode, o: { asked?: boolean; beside?: boolean } = {}) => {
    if (!text && open !== part && !(o.asked && can)) return null;
    return (
      <div className="dec-fact" key={part} data-part={SPOTS[part]}>
        <dt>{label}</dt>
        <dd>
          {open === part ? (
            doc.form(part)
          ) : !text ? (
            <AddPart doc={doc} part={part} />
          ) : o.beside ? (
            <>
              {text}
              <Pencil doc={doc} part={part} />
            </>
          ) : (
            <Value doc={doc} part={part} text={text} />
          )}
        </dd>
      </div>
    );
  };
  const more: [DecisionPartId, boolean][] = [
    ["review-by", !d.reviewBy],
    ["deciders", !d.deciders.length],
    ["tags", !d.tags.length],
    ["about", !d.affects.length],
  ];
  const offered = more.flatMap(([part, empty]) => (empty && open !== part ? [part] : []));
  return (
    <>
      <dl className="dec-facts">
        {row("date", "Date", d.date, { asked: true })}
        {row("deciders", "Decided by", d.deciders.join(", "))}
        {d.proposedBy && (
          <div className="dec-fact" data-part="proposedBy">
            <dt>Proposed by</dt>
            <dd data-testid="decision-proposed-by">{d.proposedBy}</dd>
          </div>
        )}
        {row("review-by", "Review by", d.reviewBy)}
        {row("decide-by", "Decide by", d.decideBy, { asked: d.kind === "deferred" })}
        {row("expires", "Expires", d.expires, { asked: d.kind === "time-boxed" })}
        {row("applies-to", "Applies to", d.appliesTo, { asked: d.kind === "policy" })}
        {row("replaces", "Replaces", d.supersedes.length > 0 && links(d.supersedes), { asked: d.kind === "reversal", beside: true })}
        {row(
          "tags",
          "Tags",
          d.tags.length > 0 &&
            d.tags.map((t, i) => (
              <Fragment key={t}>
                {i > 0 && <span className="visually-hidden">, </span>}
                <span className="chip">{t}</span>
              </Fragment>
            )),
        )}
        {row(
          "about",
          "About",
          d.affects.length > 0 &&
            d.affects.map((id) => {
              const name = objectName(state, id);
              return name ? (
                <button key={id} type="button" className="chip link-chip" onClick={() => onReveal(id)} title="Show on the diagram" data-testid={`decision-about-${id}`}>
                  {name}
                </button>
              ) : (
                <span key={id} className="chip gone" title="Not in this version of the model">
                  {id} (removed)
                </span>
              );
            }),
          { beside: true },
        )}
      </dl>
      {can && offered.length > 0 && <Offers doc={doc} parts={offered} />}
    </>
  );
}

// ------------------------------------------------------------------ the status

/** The status as a button with what it can become. */
function StatusMenu({ d, replaces, onStatus }: { d: Decision; replaces: string[]; onStatus(s: DecisionStatus): void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wrap = useDismiss<HTMLSpanElement>(open, (why) => {
    if (why === "escape") button.current?.focus();
    setOpen(false);
  });
  useEffect(() => {
    if (open) wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open, wrap]);
  const note = (s: DecisionStatus) => (s === "accepted" && replaces.length ? `Marks ${replaces.join(", ")} as superseded` : STATUS_NOTE[s]);
  return (
    // Safari gives a pressed button no focus: a press in the menu would take the focus out of it, and the menu would be gone before the click.
    <span className="dec-status-wrap" ref={wrap} onKeyDown={menuArrows} onMouseDown={(e) => e.preventDefault()} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button
        ref={button}
        type="button"
        className={`dec-status s-${d.status}`}
        onClick={() => {
          button.current?.focus();
          setOpen(!open);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="decision-status"
      >
        <span className="visually-hidden">Change the status: </span>
        <span className="dec-status-word">{DECISION_STATUS_LABEL[d.status]}</span>
        <Icon name="chevron" size={11} />
      </button>
      {open && (
        <div className="pop-menu" role="menu" aria-label="What the status becomes" data-testid="decision-status-menu">
          {nextStatuses(d).map((s) => (
            <button
              key={s}
              type="button"
              role="menuitem"
              className="menu-with-note"
              onClick={() => {
                button.current?.focus();
                setOpen(false);
                onStatus(s);
              }}
              data-testid={`decision-status-${s}`}
            >
              {DECISION_STATUS_LABEL[s]}
              {note(s) && <span className="muted small">{note(s)}</span>}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
