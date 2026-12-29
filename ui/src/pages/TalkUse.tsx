/**
 * What a person can do with an answer of "Talk it through" (Wave 20b): save it as a note, propose a decision with it, or put a
 * question that nobody could answer on the checklist. Nothing is written before a press: each opens a dialog that shows what will
 * be written, lets the person change it, and says who will see it.
 */

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { noteOf } from "../../../src/shared/talkWords";
import { api } from "../api";
import { errorMessage, notify } from "../common/notify";
import { needsText } from "../common/permissionText";
import { findOutText, holdsAnswer, USE_OFF_REF, USE_OFF_SERVER, USE_OFF_TESTING } from "../common/talkText";
import { useDismiss } from "../common/useDismiss";
import { useUnsavedGuard } from "../common/useUnsavedGuard";
import { objectName } from "../common/objectName";
import type { ChecklistApi } from "../hooks/useChecklist";
import { Modal } from "../panels/formParts";
import type { AppState, BmoTalkQuestion, BmoTalkReply, BmoTalkRound, ChecklistResponse, Decision } from "../types";
import type { Permission } from "../../../src/shared/permissions.js";

/**
 * What was written from an answer on this visit; it is not stored in the conversation. What the page says goes by what the version
 * shown holds (`usedNow`): this only knows a text again that was changed before it was saved, and bridges the moment until the
 * write is read back. `at`: the version it was written in, as it was before.
 */
export interface Used {
  note?: { id: string; text: string; of: string; at: string };
  decision?: { id: string; title: string; of: string; at: string };
  checklist?: { id: string; before: ChecklistResponse | null };
}

export interface TalkUses {
  state: AppState;
  /** The version shown, as it is now: another text after each change of it. */
  at: string;
  /** The decisions of the version shown, with what they say. */
  decisions: readonly Decision[];
  checklist: ChecklistApi;
  testing: boolean;
  /** The stored conversation: what was done with an answer belongs to it, and goes with it. */
  conversation: string;
  /** Read the model again after a write. */
  refresh(): Promise<unknown>;
  openDecision(id: string): void;
  used: ReadonlyMap<string, Used>;
  mark(key: string, used: Used): void;
  say(text: string): void;
}

/** Why the model shown cannot be written to, or why this person cannot; null: they can. */
function offModel({ state, testing }: TalkUses, may: boolean, needs: Permission, what: string): string | null {
  if (state.model.ref.startsWith("ref:")) return USE_OFF_REF;
  if (testing) return USE_OFF_TESTING;
  return off(state, may, needs, what);
}

/** The same for what is beside the model, as the checklist: it can be written whatever version is shown. */
function off(state: AppState, may: boolean, needs: Permission, what: string): string | null {
  if (state.readOnlyServer) return USE_OFF_SERVER;
  return may ? null : `Your role cannot ${what} here.${needsText(state, needs)}`;
}

interface Target {
  type: "element" | "relationship";
  id: string;
  name: string;
}

/** Where an answer can go: what the question is about, and the part of the round; only what the version shown has. */
function targetsOf(state: AppState, q: BmoTalkQuestion, round: BmoTalkRound): Target[] {
  const ids = [...new Set([q.about?.id, round.id].filter((x): x is string => x !== undefined))];
  return ids.flatMap((id) => {
    const type = state.elements.some((e) => e.id === id) ? "element" : state.relationships.some((r) => r.id === id) ? "relationship" : null;
    const name = type && objectName(state, id);
    return type && name ? [{ type, id, name }] : [];
  });
}

/** What is there now of an answer, in the version shown. `whole`: with its text; else something is about the same question. */
interface UsedNow {
  note: { name: string; whole: boolean } | null;
  decision: { id: string; whole: boolean } | null;
}

function usedNow(uses: TalkUses, key: string, q: BmoTalkQuestion, reply: BmoTalkReply, round: BmoTalkRound): UsedNow {
  const { state } = uses;
  const kept = uses.used.get(key);
  const of = noteOf(q, reply);
  const targets = targetsOf(state, q, round);
  const notesOf = ({ type, id }: Target): string => (type === "element" ? state.elements : state.relationships).find((x) => x.id === id)?.notes ?? "";
  const mine = kept?.note?.of === of ? kept.note : undefined;
  const notes = targets.flatMap((t) => {
    const saved = mine?.id === t.id && (mine.at === uses.at || notesOf(t).includes(mine.text));
    const holds = saved ? "all" : holdsAnswer(notesOf(t), q, reply);
    return holds ? [{ name: t.name, whole: holds === "all" }] : [];
  });
  const made = kept?.decision?.of === of ? kept.decision : undefined;
  if (made && (made.at === uses.at || state.decisions.some((d) => d.id === made.id && d.title === made.title))) return { note: best(notes), decision: { id: made.id, whole: true } };
  const decisions = uses.decisions.flatMap((d) => {
    const holds = holdsAnswer(d.context, q, reply);
    return holds ? [{ id: d.id, whole: holds === "all" }] : [];
  });
  return { note: best(notes), decision: best(decisions) };
}
const best = <T extends { whole: boolean }>(all: T[]): T | null => all.find((x) => x.whole) ?? all[0] ?? null;

const NOT_HERE = "This part is not in the version you are looking at.";

interface Props {
  q: BmoTalkQuestion;
  reply: BmoTalkReply | undefined;
  round: BmoTalkRound;
  /** Names the question for this visit: its turn and number. */
  at: string;
  /** The ID of the question's text. */
  qid: string;
  uses: TalkUses;
}

export function TalkUse({ q, reply, round, at, qid, uses }: Props) {
  const key = `${uses.conversation}/${round.id}/${at}`;
  const answered = !!reply && !("skip" in reply) && !("unknown" in reply);
  const used = answered ? usedNow(uses, key, q, reply, round) : null;
  return (
    <div className="talk-use small">
      {answered ? <UseAnswer q={q} reply={reply} round={round} at={key} qid={qid} uses={uses} /> : <AddToChecklist q={q} round={round} at={key} qid={qid} uses={uses} />}
      {used?.note && <span data-testid="talk-used-note">{used.note.whole ? `Saved as a note on ${used.note.name}.` : `There is a note about this question on ${used.note.name}.`}</span>}
      {used?.decision && (
        <span className="row" data-testid="talk-used-decision">
          {used.decision.whole ? `Proposed as decision ${used.decision.id}.` : `Decision ${used.decision.id} is about this question.`}
          <button type="button" className="tiny" onClick={() => uses.openDecision(used.decision!.id)} data-testid="talk-open-decision">
            Open it
          </button>
        </span>
      )}
    </div>
  );
}

function UseAnswer({ q, reply, round, at, qid, uses }: Props & { reply: BmoTalkReply }) {
  const { state } = uses;
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<"note" | "decision" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const ref = useDismiss<HTMLSpanElement>(menu, (why) => {
    setMenu(false);
    if (why === "escape") button.current?.focus();
  });
  const id = useId();
  const noteOff = offModel(uses, state.can.editThis && !state.readOnly, "edit", "change the model");
  const decisionOff = offModel(uses, !state.readOnly || !!state.can.propose, "decision.propose", "propose a decision");
  const open = (what: "note" | "decision") => {
    // The focus goes back to this button when the dialog closes: the one that was pressed is gone with the list.
    flushSync(() => setMenu(false));
    button.current?.focus();
    setDialog(what);
  };
  const item = (what: "note" | "decision", text: string, why: string | null) => (
    <>
      <button
        type="button"
        className="ghost small"
        aria-disabled={why ? true : undefined}
        aria-describedby={why ? `${id}-${what}` : undefined}
        onClick={() => !why && open(what)}
        data-testid={`talk-use-${what}`}
      >
        {text}
      </button>
      {why && (
        <span className="muted" id={`${id}-${what}`} data-testid={`talk-use-${what}-off`}>
          {why}
        </span>
      )}
    </>
  );
  return (
    <span ref={ref} className="talk-use-menu">
      <button ref={button} type="button" className="tiny" aria-expanded={menu} aria-describedby={qid} onClick={() => setMenu((m) => !m)} data-testid="talk-use">
        Use this answer
      </button>
      {menu && (
        <span className="talk-use-list" role="group" aria-label="Use this answer" data-menu>
          {item("note", "Save as a note…", noteOff)}
          {item("decision", "Propose a decision…", decisionOff)}
        </span>
      )}
      {dialog === "note" && <NoteDialog q={q} reply={reply} round={round} at={at} qid={qid} uses={uses} onClose={() => setDialog(null)} />}
      {dialog === "decision" && <DecisionDialog q={q} reply={reply} round={round} at={at} qid={qid} uses={uses} onClose={() => setDialog(null)} />}
    </span>
  );
}

/** The title of the draft on screen; null: the main model is. */
const draftShown = (state: AppState): string | null =>
  state.model.ref.startsWith("draft:") ? (state.drafts.find((d) => `draft:${d.id}` === state.model.ref)?.title ?? state.model.ref.slice("draft:".length)) : null;

/** What a write becomes: `what` the model, or the draft, which is named. */
const becomes = (state: AppState, what: string): string => {
  const draft = draftShown(state);
  return draft === null ? `This becomes ${what} the model.` : `This becomes ${what} the draft “${draft}”. The main model changes when the draft is applied.`;
};

/** The write is done whatever comes of reading it back: a failed reload must not look like a failed write, or a second press writes twice. */
const readBack = (reload: () => Promise<unknown>): void => void reload().catch((e: unknown) => notify.error(errorMessage(e)));

const whoSees = (state: AppState): string => (state.me ? "Everyone who can see this project will be able to read this." : "");

/** The frame of the three dialogs: a form, who sees what it writes, a refusal, and two buttons. */
function Write({
  title,
  testId,
  changed,
  offWhy,
  note,
  action,
  onClose,
  onWrite,
  children,
}: {
  title: string;
  testId: string;
  changed: boolean;
  /** Why it cannot be written; null: it can. */
  offWhy: string | null;
  /** Who will see it, and what it becomes. */
  note: string;
  action: string;
  onClose(): void;
  onWrite(): Promise<void>;
  children: ReactNode;
}) {
  const leave = useUnsavedGuard(changed, { scope: "dialog", message: "What you typed here is not saved yet.", fix: `Press “${action}”.`, onDiscard: onClose });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || offWhy) return;
    setBusy(true);
    setError(null);
    void onWrite().then(
      () => onClose(),
      (x) => {
        setError(errorMessage(x));
        setBusy(false);
      },
    );
  };
  return (
    <Modal title={title} onClose={onClose} guard={leave} testId={testId}>
      <form onSubmit={submit}>
        {children}
        <p className="small" id={`${id}-n`} data-testid="talk-dialog-who">
          {note}
        </p>
        {(offWhy ?? error) && (
          <p className="error-text small" role="alert" data-testid="talk-dialog-error">
            {offWhy ?? error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={() => void leave().then((ok) => ok && onClose())}>
            Cancel
          </button>
          <button type="submit" className="primary" aria-disabled={!!offWhy || busy || undefined} aria-describedby={`${id}-n`} data-testid="talk-dialog-ok">
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type DialogProps = Props & { reply: BmoTalkReply; onClose(): void };

function Where({ targets, at, onPick }: { targets: Target[]; at: string; onPick(id: string): void }) {
  if (targets.length === 0) return null;
  if (targets.length === 1)
    return (
      <p className="small" data-testid="talk-dialog-where">
        On <strong>{targets[0]!.name}</strong>
      </p>
    );
  return (
    <label className="field">
      <span>Where</span>
      <select value={at} onChange={(e) => onPick(e.target.value)} data-testid="talk-dialog-target">
        {targets.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function NoteDialog({ q, reply, round, at, uses, onClose }: DialogProps) {
  const targets = targetsOf(uses.state, q, round);
  const [first] = useState(() => noteOf(q, reply));
  const [text, setText] = useState(first);
  const [picked, setPicked] = useState<string | null>(null);
  const target = targets.find((t) => t.id === picked) ?? targets[0];
  return (
    <Write
      title="Save as a note"
      testId="talk-note-dialog"
      changed={text !== first}
      offWhy={target ? null : NOT_HERE}
      note={[whoSees(uses.state), becomes(uses.state, "part of")].filter(Boolean).join(" ")}
      action="Save the note"
      onClose={onClose}
      onWrite={async () => {
        await api.addNote({ type: target!.type, id: target!.id }, text);
        uses.mark(at, { note: { id: target!.id, text: text.trim(), of: noteOf(q, reply), at: uses.at } });
        readBack(uses.refresh);
        uses.say(`Saved as a note on ${target!.name}.`);
      }}
    >
      <Where targets={targets} at={target?.id ?? ""} onPick={setPicked} />
      <label className="field">
        <span>The note</span>
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} data-testid="talk-dialog-text" />
      </label>
    </Write>
  );
}

function DecisionDialog({ q, reply, round, at, uses, onClose }: DialogProps) {
  const targets = targetsOf(uses.state, q, round);
  const [first] = useState(() => noteOf(q, reply));
  const [title, setTitle] = useState("");
  const [context, setContext] = useState(first);
  const [decision, setDecision] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const target = targets.find((t) => t.id === picked) ?? targets[0];
  return (
    <Write
      title="Propose a decision"
      testId="talk-decision-dialog"
      changed={title !== "" || decision !== "" || context !== first}
      offWhy={target ? null : NOT_HERE}
      note={[whoSees(uses.state), becomes(uses.state, "a proposed decision in")].filter(Boolean).join(" ")}
      action="Propose it"
      onClose={onClose}
      onWrite={async () => {
        const made = await api.createDecision({ title, context, decision, status: "proposed", affects: [target!.id] });
        uses.mark(at, { decision: { id: made.id, title: title.trim(), of: noteOf(q, reply), at: uses.at } });
        readBack(uses.refresh);
        uses.say(`Proposed as decision ${made.id}.`);
      }}
    >
      <Where targets={targets} at={target?.id ?? ""} onPick={setPicked} />
      <label className="field">
        <span>Title</span>
        <input autoFocus value={title} placeholder="What was decided, in a few words" onChange={(e) => setTitle(e.target.value)} data-testid="talk-dialog-title" />
      </label>
      <label className="field">
        <span>Context</span>
        <textarea rows={6} value={context} onChange={(e) => setContext(e.target.value)} data-testid="talk-dialog-text" />
      </label>
      <label className="field">
        <span>Decision (can be written later)</span>
        <textarea rows={3} value={decision} onChange={(e) => setDecision(e.target.value)} data-testid="talk-dialog-decision" />
      </label>
    </Write>
  );
}

function AddToChecklist({ q, round, at, qid, uses }: Omit<Props, "reply">) {
  const { state, checklist } = uses;
  const [dialog, setDialog] = useState(false);
  const id = useId();
  const task = findOutText(q.text);
  const made = uses.used.get(at)?.checklist;
  const there = (!!made && made.before === checklist.data) || !!checklist.data?.items.some((i) => i.text === task || i.id === made?.id);
  const why = off(state, checklist.can, "checklist", "change the checklist");
  const target = targetsOf(state, q, round).find((t) => t.type === "element");
  return (
    <>
      <button
        type="button"
        className="tiny"
        data-there={there || undefined}
        aria-disabled={there || why ? true : undefined}
        aria-describedby={why ? id : qid}
        onClick={() => !there && !why && setDialog(true)}
        data-testid="talk-to-checklist"
      >
        {there ? "On the checklist" : "Add to the checklist"}
      </button>
      {why && !there && (
        <span className="muted" id={id} data-testid="talk-to-checklist-off">
          {why}
        </span>
      )}
      {dialog && (
        <ChecklistDialog
          first={task}
          onClose={() => setDialog(false)}
          who={state.me ? "Everyone on the project sees the checklist." : "It goes on the project's checklist."}
          onAdd={async (text) => {
            const { id: item } = await api.checklistAdd({ kind: "task", source: "bmo", text, ...(target ? { target: { type: "element" as const, id: target.id } } : {}) });
            uses.mark(at, { checklist: { id: item, before: checklist.data } });
            readBack(checklist.reload);
            uses.say("Added to the checklist.");
          }}
        />
      )}
    </>
  );
}

function ChecklistDialog({ first, who, onAdd, onClose }: { first: string; who: string; onAdd(text: string): Promise<void>; onClose(): void }) {
  const [text, setText] = useState(first);
  return (
    <Write title="Add to the checklist" testId="talk-checklist-dialog" changed={text !== first} offWhy={null} note={who} action="Add the task" onClose={onClose} onWrite={() => onAdd(text)}>
      <label className="field">
        <span>The task, in BMO's words</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="talk-dialog-text" />
      </label>
    </Write>
  );
}
